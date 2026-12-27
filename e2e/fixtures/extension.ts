import {
  chromium,
  test as base,
  type BrowserContext,
  type CDPSession,
  type Page,
} from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  CHROME_DIST_DIR,
  E2E_DIR,
  startStaticDirServer,
  type ManagedServer,
} from "./servers";

interface CdpDomNode {
  nodeId: number;
  nodeName: string;
  nodeValue?: string;
  attributes?: string[];
  children?: CdpDomNode[];
  shadowRoots?: CdpDomNode[];
  contentDocument?: CdpDomNode;
}

export interface ExtensionBackendController {
  setOffline: (offline: boolean) => void;
  setAiStatus: (patch: Record<string, unknown>) => void;
  setMatches: (matches: Array<Record<string, unknown>>) => void;
  setOpenAiSettingsResponse: (response: {
    status?: number;
    body: Record<string, unknown>;
  }) => void;
  requests: Array<{ method: string; path: string; body: Record<string, unknown> | null }>;
}

export interface ClosedShadowBox {
  nodeId: number;
  text: string;
  x: number;
  y: number;
}

function getAttr(node: CdpDomNode, name: string): string | null {
  const attrs = node.attributes || [];
  for (let i = 0; i + 1 < attrs.length; i += 2) {
    if (attrs[i] === name) return attrs[i + 1];
  }
  return null;
}

function collectText(node: CdpDomNode): string {
  if (node.nodeName === "#text") return node.nodeValue || "";
  let out = "";
  for (const child of node.children || []) out += collectText(child);
  return out;
}

function findInShadowNodes(
  node: CdpDomNode,
  predicate: (n: CdpDomNode) => boolean,
  insideShadow = false,
  out: CdpDomNode[] = [],
): CdpDomNode[] {
  if (insideShadow && predicate(node)) {
    out.push(node);
  }
  for (const sr of node.shadowRoots || []) {
    findInShadowNodes(sr, predicate, true, out);
  }
  for (const child of node.children || []) {
    findInShadowNodes(child, predicate, insideShadow, out);
  }
  if (node.contentDocument) {
    findInShadowNodes(node.contentDocument, predicate, insideShadow, out);
  }
  return out;
}

/** Query an element inside a closed Shadow DOM via CDP without relaxing mode:"closed". */
export async function findClosedShadowBoxes(
  page: Page,
  classToken: string,
  ...alsoRequiredClasses: string[]
): Promise<ClosedShadowBox[]> {
  const cdp: CDPSession = await page.context().newCDPSession(page);
  try {
    const { root } = (await cdp.send("DOM.getDocument", {
      depth: -1,
      pierce: true,
    })) as { root: CdpDomNode };
    const matches = findInShadowNodes(root, (n) => {
      const tokens = (getAttr(n, "class") || "").split(/\s+/);
      return [classToken, ...alsoRequiredClasses].every((t) => tokens.includes(t));
    });

    const boxes: ClosedShadowBox[] = [];
    for (const m of matches) {
      try {
        const { model } = (await cdp.send("DOM.getBoxModel", {
          nodeId: m.nodeId,
        })) as { model: { content: number[] } };
        const q = model.content;
        const x = (q[0] + q[2] + q[4] + q[6]) / 4;
        const y = (q[1] + q[3] + q[5] + q[7]) / 4;
        boxes.push({
          nodeId: m.nodeId,
          text: collectText(m).trim(),
          x,
          y,
        });
      } catch {
        // Hidden element has no layout box model
      }
    }
    return boxes;
  } finally {
    await cdp.detach().catch(() => {});
  }
}

export async function installExtensionBackendMocks(
  context: BrowserContext,
): Promise<ExtensionBackendController> {
  let offline = false;
  let aiStatus: Record<string, unknown> = {
    preference: {
      backend: "bundled",
      model_key: "2b",
      device: "gpu",
      proofreading_language: "en-US",
    },
    models_ready: { "2b": true, "0.8b": false, quality: false },
    model_key: "2b",
    loaded_model_key: null,
    is_model_loaded: false,
    loaded_device: null,
    ollama_available: false,
    lmstudio_available: false,
    active_backend: "bundled",
    active_model_key: "2b",
  };
  let matches: Array<Record<string, unknown>> = [
    {
      offset: 0,
      length: 6,
      message: "Possible spelling mistake found.",
      replacements: ["Error"],
      category: "TYPOS",
    },
  ];
  let dictWords: string[] = [];
  let dictRevision = 1;
  let openAiSettingsResponse: { status?: number; body: Record<string, unknown> } = {
    status: 200,
    body: { ok: true, queued: false, desktop_available: false },
  };
  const requests: ExtensionBackendController["requests"] = [];

  await context.route(
    (url) =>
      url.hostname === "127.0.0.1" &&
      (url.port === "18000" || url.port === "8000"),
    async (route) => {
      const req = route.request();
      const parsed = new URL(req.url());
      const reqPath = parsed.pathname;
      let body: Record<string, unknown> | null = null;
      const raw = req.postData();
      if (raw) {
        try {
          body = JSON.parse(raw);
        } catch {
          body = null;
        }
      }
      requests.push({ method: req.method(), path: reqPath, body });

      if (offline) {
        await route.abort("connectionrefused");
        return;
      }

      // Only port 18000 answers as active desktop daemon; abort 8000 cleanly.
      if (parsed.port === "8000") {
        await route.abort("connectionrefused");
        return;
      }

      const origin = req.headers()["origin"] || "*";
      const corsHeaders = {
        "access-control-allow-origin": origin,
        "access-control-allow-methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
        "access-control-allow-headers": "Authorization, Content-Type",
        vary: "Origin",
      };

      if (req.method() === "OPTIONS") {
        await route.fulfill({ status: 204, headers: corsHeaders });
        return;
      }

      const json = (data: unknown, status = 200) =>
        route.fulfill({
          status,
          headers: corsHeaders,
          contentType: "application/json",
          body: JSON.stringify(data),
        });

      if (reqPath === "/extension/ping") {
        await json({ ok: true, app: "lexicon" });
        return;
      }
      if (reqPath === "/auth/handshake") {
        await json({ ok: true, token: "e2e-ext-token" });
        return;
      }
      if (reqPath === "/ai/status/lite" || reqPath === "/ai/status") {
        await json(aiStatus);
        return;
      }
      if (reqPath === "/dictionary") {
        await json({ words: dictWords, revision: dictRevision });
        return;
      }
      if (reqPath === "/dictionary/add") {
        const word = String(body?.word || "").trim();
        if (word && !dictWords.includes(word)) {
          dictWords.push(word);
          dictRevision += 1;
        }
        await json({ ok: true, words: dictWords, revision: dictRevision });
        return;
      }
      if (reqPath === "/dictionary/remove") {
        const word = String(body?.word || "").trim();
        if (dictWords.includes(word)) {
          dictWords = dictWords.filter((w) => w !== word);
          dictRevision += 1;
        }
        await json({ ok: true, words: dictWords, revision: dictRevision });
        return;
      }
      if (reqPath === "/grammar/check") {
        const text = String(body?.text || "");
        const dynamicMatches: Array<Record<string, unknown>> = [];
        for (const m of matches) {
          if (typeof m.token === "string") {
            const idx = text.indexOf(m.token);
            if (idx >= 0) {
              dynamicMatches.push({
                offset: idx,
                length: m.token.length,
                message: m.message || "Issue found.",
                replacements: m.replacements || [],
                category: m.category || "TYPOS",
              });
            }
          } else {
            dynamicMatches.push(m);
          }
        }
        await json({ matches: dynamicMatches });
        return;
      }
      if (reqPath === "/transform") {
        const text = String(body?.text || "");
        await json({ text: `Polished: ${text}` });
        return;
      }
      if (reqPath === "/extension/open-ai-settings") {
        await json(
          openAiSettingsResponse.body,
          openAiSettingsResponse.status ?? 200,
        );
        return;
      }

      await json({ ok: true });
    },
  );

  return {
    setOffline(next) {
      offline = next;
    },
    setAiStatus(patch) {
      aiStatus = { ...aiStatus, ...patch };
    },
    setMatches(next) {
      matches = next;
    },
    setOpenAiSettingsResponse(next) {
      openAiSettingsResponse = next;
    },
    requests,
  };
}

export const test = base.extend<{
  fixtureServer: ManagedServer;
  extensionContext: BrowserContext;
  extensionId: string;
  extensionBackend: ExtensionBackendController;
  openPopupForUrl: (targetUrl: string) => Promise<Page>;
}>({
  fixtureServer: async ({}, use) => {
    const server = await startStaticDirServer(path.join(E2E_DIR, "fixtures"));
    try {
      await use(server);
    } finally {
      await server.stop();
    }
  },
  extensionContext: async ({}, use) => {
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "lexicon-ext-e2e-"));
    const context = await chromium.launchPersistentContext(userDataDir, {
      channel: "chromium",
      headless: process.env.HEADED !== "1",
      args: [
        `--disable-extensions-except=${CHROME_DIST_DIR}`,
        `--load-extension=${CHROME_DIST_DIR}`,
      ],
    });
    try {
      await use(context);
    } finally {
      await context.close();
      fs.rmSync(userDataDir, { recursive: true, force: true });
    }
  },
  extensionId: async ({ extensionContext }, use) => {
    let [sw] = extensionContext.serviceWorkers();
    if (!sw) {
      sw = await extensionContext.waitForEvent("serviceworker", { timeout: 15_000 });
    }
    const extensionId = new URL(sw.url()).host;
    await use(extensionId);
  },
  extensionBackend: async ({ extensionContext }, use) => {
    const controller = await installExtensionBackendMocks(extensionContext);
    await use(controller);
  },
  openPopupForUrl: async ({ extensionContext, extensionId }, use) => {
    await use(async (targetUrl: string) => {
      const popupPage = await extensionContext.newPage();
      // Point popup's chrome.tabs.query directly at the fixture tab matching targetUrl.
      await popupPage.addInitScript((wantedUrl: string) => {
        interface TabLike {
          id?: number;
          url?: string;
        }
        interface ChromeLike {
          tabs: {
            getCurrent?: (cb: (tab?: TabLike) => void) => void;
            query: (
              queryInfo: Record<string, unknown>,
              cb?: (tabs: TabLike[]) => void,
            ) => Promise<TabLike[]> | void;
          };
        }
        const chromeObj = (window as unknown as { chrome: ChromeLike }).chrome;
        const origQuery = chromeObj.tabs.query.bind(chromeObj.tabs);
        chromeObj.tabs.query = (
          queryInfo: Record<string, unknown>,
          cb?: (tabs: TabLike[]) => void,
        ) => {
          const run = async (): Promise<TabLike[]> => {
            const allTabs = (await origQuery({})) || [];
            const selfTab = chromeObj.tabs.getCurrent
              ? await new Promise<TabLike | undefined>((res) =>
                  chromeObj.tabs.getCurrent!((t) => res(t)),
                )
              : undefined;
            const target =
              allTabs.find((t: TabLike) => (t.url || "").startsWith(wantedUrl)) ||
              allTabs.find(
                (t: TabLike) =>
                  t.id !== selfTab?.id &&
                  !(t.url || "").startsWith("chrome-extension:") &&
                  !(t.url || "").startsWith("about:"),
              );
            if (target) {
              return [{ ...target, url: target.url || wantedUrl }];
            }
            return (await origQuery(queryInfo)) || [];
          };
          if (typeof cb === "function") {
            run().then(cb);
            return;
          }
          return run();
        };
      }, targetUrl);
      await popupPage.goto(`chrome-extension://${extensionId}/popup.html`);
      return popupPage;
    });
  },
});

export { expect } from "@playwright/test";
