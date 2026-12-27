import type { BrowserContext, CDPSession, Page } from "@playwright/test";
import {
  expect,
  findClosedShadowBoxes,
  test,
} from "../../fixtures/extension";

interface TargetCdpHandle {
  evalJson: <T>(expression: string) => Promise<T>;
  close: () => Promise<void>;
}

/**
 * Open the real toolbar popup (where sender.tab is undefined) via
 * chrome.action.openPopup() and attach over CDP.
 */
async function openRealToolbarPopup(
  context: BrowserContext,
  page: Page,
  extensionId: string,
): Promise<TargetCdpHandle> {
  let [sw] = context.serviceWorkers();
  if (!sw) {
    sw = await context.waitForEvent("serviceworker", { timeout: 15_000 });
  }
  await sw.evaluate(() => {
    const extChrome = globalThis as unknown as {
      chrome: { action: { openPopup: () => Promise<void> } };
    };
    return extChrome.chrome.action.openPopup();
  });
  const cdp: CDPSession = await context.newCDPSession(page);
  try {
    const popupUrl = `chrome-extension://${extensionId}/popup.html`;
    let targetId = "";
    for (let i = 0; i < 40; i++) {
      const { targetInfos } = (await cdp.send("Target.getTargets")) as {
        targetInfos: Array<{ targetId: string; url: string }>;
      };
      const match = targetInfos.find((t) => t.url === popupUrl);
      if (match) {
        targetId = match.targetId;
        break;
      }
      await page.waitForTimeout(100);
    }
    if (!targetId) {
      throw new Error("Toolbar popup target did not open.");
    }

    const { sessionId } = (await cdp.send("Target.attachToTarget", {
      targetId,
      flatten: false,
    })) as { sessionId: string };

    let nextId = 1;
    const pending = new Map<
      number,
      { resolve: (value: unknown) => void; reject: (err: Error) => void }
    >();
    cdp.on("Target.receivedMessageFromTarget", (event) => {
      if (event.sessionId !== sessionId) return;
      const msg = JSON.parse(event.message) as {
        id?: number;
        result?: unknown;
        error?: { message?: string };
      };
      if (!msg.id || !pending.has(msg.id)) return;
      const entry = pending.get(msg.id)!;
      pending.delete(msg.id);
      if (msg.error) {
        entry.reject(new Error(msg.error.message || "CDP target error"));
      } else {
        entry.resolve(msg.result);
      }
    });

    const send = async (method: string, params: Record<string, unknown> = {}) => {
      const id = nextId++;
      const resultPromise = new Promise<unknown>((resolve, reject) => {
        pending.set(id, { resolve, reject });
      });
      await cdp.send("Target.sendMessageToTarget", {
        sessionId,
        message: JSON.stringify({ id, method, params }),
      });
      return resultPromise;
    };

    // Playwright context.route does not attach to CDP-only toolbar popup bubbles.
    // Answer popup.js's discovery probe here; background.js calls still hit extensionBackend.
    cdp.on("Target.receivedMessageFromTarget", (event) => {
      if (event.sessionId !== sessionId) return;
      const msg = JSON.parse(event.message) as {
        method?: string;
        params?: {
          requestId?: string;
          request?: { url?: string; method?: string; headers?: Record<string, string> };
        };
      };
      if (msg.method !== "Fetch.requestPaused" || !msg.params?.requestId) return;
      const requestId = msg.params.requestId;
      const reqUrl = msg.params.request?.url || "";
      const reqMethod = msg.params.request?.method || "GET";
      const parsed = new URL(reqUrl);
      if (parsed.port === "8000") {
        void send("Fetch.failRequest", { requestId, errorReason: "ConnectionRefused" }).catch(() => {});
        return;
      }
      const origin = msg.params.request?.headers?.Origin || msg.params.request?.headers?.origin || "*";
      const responseHeaders = [
        { name: "access-control-allow-origin", value: origin },
        { name: "access-control-allow-methods", value: "GET, POST, OPTIONS" },
        { name: "access-control-allow-headers", value: "Authorization, Content-Type" },
        { name: "content-type", value: "application/json" },
      ];
      if (reqMethod === "OPTIONS") {
        void send("Fetch.fulfillRequest", {
          requestId,
          responseCode: 204,
          responseHeaders,
        }).catch(() => {});
        return;
      }
      if (parsed.pathname === "/extension/ping") {
        void send("Fetch.fulfillRequest", {
          requestId,
          responseCode: 200,
          responseHeaders,
          body: Buffer.from(JSON.stringify({ ok: true, app: "lexicon" })).toString("base64"),
        }).catch(() => {});
        return;
      }
      if (parsed.pathname === "/auth/handshake") {
        void send("Fetch.fulfillRequest", {
          requestId,
          responseCode: 200,
          responseHeaders,
          body: Buffer.from(JSON.stringify({ ok: true, token: "e2e-ext-token" })).toString("base64"),
        }).catch(() => {});
        return;
      }
      void send("Fetch.continueRequest", { requestId }).catch(() => {});
    });

    await send("Fetch.enable", {
      patterns: [
        { urlPattern: "http://127.0.0.1:18000/*" },
        { urlPattern: "http://127.0.0.1:8000/*" },
      ],
    });
    await send("Runtime.enable");

    return {
      async evalJson<T>(expression: string): Promise<T> {
        const response = (await send("Runtime.evaluate", {
          expression,
          awaitPromise: true,
          returnByValue: true,
        })) as {
          result?: { value: T };
          exceptionDetails?: { text?: string };
        };
        if (response.exceptionDetails) {
          throw new Error(response.exceptionDetails.text || "Popup evaluation failed");
        }
        return response.result!.value;
      },
      async close() {
        await send("Page.close").catch(() => {});
        await cdp.detach().catch(() => {});
      },
    };
  } catch (error) {
    await cdp.detach().catch(() => {});
    throw error;
  }
}

test.describe("Extension Popup Status & Site Controls", () => {
  test("verifies popup status transitions (idle, paused, no-connection, disabled), dictionary add, and the all-clear badge", async ({
    extensionContext,
    extensionBackend,
    extensionId,
    fixtureServer,
    openPopupForUrl,
  }) => {
    void extensionId;
    extensionBackend.setMatches([
      {
        token: "errror",
        message: "Possible spelling mistake found.",
        replacements: ["error"],
        category: "TYPOS",
      },
    ]);

    const targetUrl = `${fixtureServer.url}/field-page.html`;
    const fieldPage = await extensionContext.newPage();
    await fieldPage.goto(targetUrl);

    const notes = fieldPage.locator("#notes");
    await notes.click();
    await fieldPage.keyboard.type("Field has errror.");
    await expect(
      fieldPage.locator("#lexicon-squiggle-layer .lexicon-squiggle").first(),
    ).toBeVisible();

    // Open popup pointed at the field fixture tab
    const popup = await openPopupForUrl(targetUrl);
    const lexStatus = popup.locator("#lex-status");
    const statusText = popup.locator("#status");

    await expect(lexStatus).toHaveAttribute("data-lex-status", "idle");
    await expect(statusText).toContainText("Lex is ready.");
    await expect(popup.locator("#proofread-language")).toContainText("en-US");

    // Paused toggle -> disabled status
    const pauseBox = popup.locator("#pause-proofreading");
    await pauseBox.check();
    await expect(lexStatus).toHaveAttribute("data-lex-status", "disabled");
    await expect(popup.locator("#settings-status")).toContainText(
      "Proofreading is paused.",
    );
    await pauseBox.uncheck();
    await expect(lexStatus).toHaveAttribute("data-lex-status", "idle");

    // Backend disconnect -> no-connection status on fresh popup probe
    extensionBackend.setOffline(true);
    const offlinePopup = await openPopupForUrl(targetUrl);
    await expect(offlinePopup.locator("#lex-status")).toHaveAttribute(
      "data-lex-status",
      "no-connection",
    );
    await offlinePopup.close();
    extensionBackend.setOffline(false);

    // Dictionary add through popup persists via /dictionary/add
    await popup.locator("#dictionary-word").fill("customlexword");
    await popup.locator("#dictionary-add-button").click();
    await expect(popup.locator("#dictionary-list")).toContainText(
      "customlexword",
    );
    // Wait for /dictionary/add to settle so the sync queue does not coalesce add+remove into a no-op.
    await expect
      .poll(() =>
        extensionBackend.requests.some(
          (req) =>
            req.method === "POST" &&
            req.path === "/dictionary/add" &&
            req.body?.word === "customlexword",
        ),
      )
      .toBe(true);

    // Dictionary remove through popup persists via /dictionary/remove
    await popup
      .locator("#dictionary-list li")
      .filter({ hasText: "customlexword" })
      .locator(".dictionary-remove")
      .click();
    await expect(popup.locator("#dictionary-list")).not.toContainText(
      "customlexword",
    );
    await expect
      .poll(() =>
        extensionBackend.requests.some(
          (req) =>
            req.method === "POST" &&
            req.path === "/dictionary/remove" &&
            req.body?.word === "customlexword",
        ),
      )
      .toBe(true);

    // Site-disable toggle -> suppresses squiggles on the target page
    const disableSite = popup.locator("#disable-site");
    await disableSite.check();
    await expect(lexStatus).toHaveAttribute("data-lex-status", "disabled");
    await expect(popup.locator("#settings-status")).toContainText(
      "Lexicon is disabled on this site.",
    );

    await fieldPage.reload();
    await fieldPage.locator("#notes").click();
    await fieldPage.keyboard.type("Another errror on disabled site");
    // No positive signal exists for "nothing rendered". Wait past the check debounce.
    await fieldPage.waitForTimeout(800);
    await expect(
      fieldPage.locator("#lexicon-squiggle-layer .lexicon-squiggle"),
    ).toHaveCount(0);

    // Re-enable site and confirm checking -> issues -> all-clear badge flow works again
    await disableSite.uncheck();
    await fieldPage.reload();
    await fieldPage.locator("#notes").click();
    await fieldPage.keyboard.type("No typos here");
    await expect
      .poll(
        async () =>
          (await findClosedShadowBoxes(fieldPage, "badge", "all-clear")).length,
      )
      .toBeGreaterThan(0);
    await expect(
      fieldPage.locator("#lexicon-squiggle-layer .lexicon-squiggle"),
    ).toHaveCount(0);
  });

  test("makes the unconfigured AI notice actionable with fallback and re-check", async ({
    extensionContext,
    extensionBackend,
    extensionId,
    fixtureServer,
    openPopupForUrl,
  }) => {
    extensionBackend.setAiStatus({
      preference: {
        backend: "auto",
        model_key: "2b",
        device: "cpu",
        proofreading_language: "en-US",
      },
      models_ready: { "2b": false, "0.8b": false, quality: false },
      ollama_available: false,
      lmstudio_available: false,
      active_backend: "none",
      active_model_key: null,
    });

    const targetUrl = `${fixtureServer.url}/field-page.html`;
    const fieldPage = await extensionContext.newPage();
    await fieldPage.goto(targetUrl);

    const popup = await openPopupForUrl(targetUrl);
    const notice = popup.locator("#ai-setup-notice");
    const openBtn = popup.locator("#ai-setup-open");
    const recheckBtn = popup.locator("#ai-setup-recheck");
    const feedback = popup.locator("#ai-setup-feedback");

    await expect(popup.locator("#lex-status")).toHaveAttribute(
      "data-lex-status",
      "idle",
    );
    await expect(notice).toBeVisible();
    await expect(notice).toContainText(
      "AI tools are not configured. Proofreading still works.",
    );
    await expect(openBtn).toBeEnabled();
    await expect(recheckBtn).toBeEnabled();

    // Notice hides when paused, site-disabled, or offline.
    await popup.locator("#pause-proofreading").check();
    await expect(notice).toBeHidden();
    await popup.locator("#pause-proofreading").uncheck();
    await expect(notice).toBeVisible();

    await popup.locator("#disable-site").check();
    await expect(notice).toBeHidden();
    await popup.locator("#disable-site").uncheck();
    await expect(notice).toBeVisible();

    // Tab-opened extension pages have sender.tab set and must be rejected.
    await openBtn.click();
    await expect(feedback).toContainText("Could not open Lexicon automatically.");
    await expect(feedback).toHaveClass(/error/);
    expect(
      extensionBackend.requests.filter(
        (req) => req.method === "POST" && req.path === "/extension/open-ai-settings",
      ).length,
    ).toBe(0);
    await popup.close();

    // Open the real toolbar popup (sender.tab is undefined).
    await fieldPage.bringToFront();
    const toolbarPopup = await openRealToolbarPopup(
      extensionContext,
      fieldPage,
      extensionId,
    );
    try {
      const readFeedback = () =>
        toolbarPopup.evalJson<{
          noticeHidden: boolean;
          text: string;
          hasError: boolean;
          engineText: string;
          openDisabled: boolean;
          recheckDisabled: boolean;
        }>(`({
          noticeHidden: Boolean(document.getElementById("ai-setup-notice")?.hidden),
          text: document.getElementById("ai-setup-feedback")?.textContent || "",
          hasError: Boolean(document.getElementById("ai-setup-feedback")?.classList.contains("error")),
          engineText: document.getElementById("engine")?.textContent || "",
          openDisabled: Boolean(document.getElementById("ai-setup-open")?.disabled),
          recheckDisabled: Boolean(document.getElementById("ai-setup-recheck")?.disabled),
        })`);

      const clickAndWaitFeedback = async (selector: string, expectedText: string) => {
        await toolbarPopup.evalJson(`document.querySelector(${JSON.stringify(selector)}).click()`);
        await expect
          .poll(async () => (await readFeedback()).text)
          .toContain(expectedText);
        const state = await readFeedback();
        expect(state.hasError).toBe(false);
        expect(state.openDisabled).toBe(false);
        expect(state.recheckDisabled).toBe(false);
      };

      await expect
        .poll(async () => (await readFeedback()).noticeHidden)
        .toBe(false);

      // Stale/headless daemon -> inline fallback steps
      extensionBackend.setOpenAiSettingsResponse({
        status: 200,
        body: { ok: true, queued: false, desktop_available: false },
      });
      await clickAndWaitFeedback(
        "#ai-setup-open",
        "Open Lexicon, go to Settings → Lex's Engine to set up a model, then click Check again.",
      );

      // Desktop shell active -> opening hint
      extensionBackend.setOpenAiSettingsResponse({
        status: 200,
        body: { ok: true, queued: true, desktop_available: true },
      });
      await clickAndWaitFeedback(
        "#ai-setup-open",
        "Opening Settings → Lex's Engine in Lexicon.",
      );

      // Older daemon returning 404 -> inline fallback steps
      extensionBackend.setOpenAiSettingsResponse({
        status: 404,
        body: { detail: "Not Found" },
      });
      await clickAndWaitFeedback(
        "#ai-setup-open",
        "Open Lexicon, go to Settings → Lex's Engine to set up a model, then click Check again.",
      );

      // Cooldown 429 -> calm status message
      extensionBackend.setOpenAiSettingsResponse({
        status: 429,
        body: { ok: false, error: "rate_limited" },
      });
      await clickAndWaitFeedback(
        "#ai-setup-open",
        "Already opening Lexicon. Check the app window or taskbar.",
      );

      expect(
        extensionBackend.requests.filter(
          (req) => req.method === "POST" && req.path === "/extension/open-ai-settings",
        ).length,
      ).toBe(4);

      // Check again while still unconfigured
      await clickAndWaitFeedback(
        "#ai-setup-recheck",
        "Still not configured. Finish setup in Lexicon, then check again.",
      );
      expect((await readFeedback()).noticeHidden).toBe(false);

      // Check again once a local model becomes ready
      extensionBackend.setAiStatus({
        models_ready: { "2b": true, "0.8b": false, quality: false },
        active_backend: "bundled",
        active_model_key: "2b",
      });
      await toolbarPopup.evalJson(`document.getElementById("ai-setup-recheck").click()`);
      await expect
        .poll(async () => (await readFeedback()).noticeHidden)
        .toBe(true);
      await expect
        .poll(async () => (await readFeedback()).engineText)
        .toContain("Standard");
    } finally {
      await toolbarPopup.close();
    }

    // Offline popup hides the unconfigured AI notice
    extensionBackend.setAiStatus({
      models_ready: { "2b": false, "0.8b": false, quality: false },
      active_backend: "none",
      active_model_key: null,
    });
    extensionBackend.setOffline(true);
    const offlinePopup = await openPopupForUrl(targetUrl);
    await expect(offlinePopup.locator("#lex-status")).toHaveAttribute(
      "data-lex-status",
      "no-connection",
    );
    await expect(offlinePopup.locator("#ai-setup-notice")).toBeHidden();
    await offlinePopup.close();
  });
});
