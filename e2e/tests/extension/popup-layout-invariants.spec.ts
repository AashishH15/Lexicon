import type { CDPSession, Page } from "@playwright/test";
import { expect, findClosedShadowBoxes, test } from "../../fixtures/extension";
import { AUDIT_LAYOUT_AND_CONTRAST_FN } from "../../fixtures/visual-invariants.mjs";

interface AuditResult {
  contrastFailures: Array<Record<string, unknown>>;
  uiContrastFailures: Array<Record<string, unknown>>;
  overflowFailures: Array<Record<string, unknown>>;
  skippedCount: number;
}

async function auditPopup(page: Page, label: string) {
  const result = await page.evaluate((src) => {
    const fn = new Function("doc", "win", "options", `return (${src})(doc, win, options);`);
    return fn(document, window, { clipSelector: "body", checkHorizontalClip: true }) as AuditResult;
  }, AUDIT_LAYOUT_AND_CONTRAST_FN);
  expect(result.overflowFailures, `chrome popup ${label} overflow`).toEqual([]);
  expect(result.contrastFailures, `chrome popup ${label} text contrast`).toEqual([]);
  expect(result.uiContrastFailures, `chrome popup ${label} UI contrast`).toEqual([]);
}

async function auditClosedPanel(page: Page, label: string) {
  const cdp: CDPSession = await page.context().newCDPSession(page);
  try {
    const { root } = (await cdp.send("DOM.getDocument", { depth: -1, pierce: true })) as {
      root: { nodeId: number; attributes?: string[]; children?: unknown[]; shadowRoots?: unknown[] };
    };
    const findPanel = (node: { nodeId: number; attributes?: string[]; children?: unknown[]; shadowRoots?: unknown[] }): number | null => {
      const attrs = node.attributes || [];
      for (let i = 0; i + 1 < attrs.length; i += 2) {
        if (attrs[i] === "class" && attrs[i + 1].split(/\s+/).includes("panel")) {
          return node.nodeId;
        }
      }
      for (const sr of (node.shadowRoots || []) as typeof node[]) {
        const hit = findPanel(sr);
        if (hit) return hit;
      }
      for (const ch of (node.children || []) as typeof node[]) {
        const hit = findPanel(ch);
        if (hit) return hit;
      }
      return null;
    };
    const nodeId = findPanel(root);
    expect(nodeId, `open .panel for ${label}`).toBeTruthy();
    const { object } = (await cdp.send("DOM.resolveNode", { nodeId: nodeId! })) as {
      object: { objectId: string };
    };
    const { result } = (await cdp.send("Runtime.callFunctionOn", {
      objectId: object.objectId,
      returnByValue: true,
      functionDeclaration: `function () {
        const panel = this;
        const win = panel.ownerDocument.defaultView;
        const clamp01 = (n) => Math.max(0, Math.min(1, n));
        const parseColor = (raw) => {
          if (!raw) return null;
          const s = String(raw).trim().toLowerCase();
          if (s === "transparent") return [0, 0, 0, 0];
          const m = s.match(/^rgba?\\(\\s*([\\d.]+)[,\\s]+([\\d.]+)[,\\s]+([\\d.]+)(?:\\s*[,/]\\s*([\\d.]+%?))?\\s*\\)$/);
          if (!m) return null;
          const a = m[4] === undefined ? 1 : m[4].endsWith("%") ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
          return [Number(m[1]), Number(m[2]), Number(m[3]), clamp01(a)];
        };
        const blend = (fg, bg) => {
          const a = fg[3] + bg[3] * (1 - fg[3]);
          if (a <= 0) return [0, 0, 0, 0];
          return [
            (fg[0] * fg[3] + bg[0] * bg[3] * (1 - fg[3])) / a,
            (fg[1] * fg[3] + bg[1] * bg[3] * (1 - fg[3])) / a,
            (fg[2] * fg[3] + bg[2] * bg[3] * (1 - fg[3])) / a,
            a,
          ];
        };
        const lum = (rgb) => {
          const ch = (v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
          return 0.2126 * ch(rgb[0]) + 0.7152 * ch(rgb[1]) + 0.0722 * ch(rgb[2]);
        };
        const cr = (a, b) => {
          const l1 = lum(a), l2 = lum(b);
          return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
        };
        const bgOf = (el) => {
          const chain = [];
          let cur = el;
          while (cur && cur !== panel.parentNode && cur.nodeType === 1) {
            chain.push(cur);
            cur = cur.parentElement;
          }
          chain.reverse();
          let acc = [255, 255, 255, 1];
          for (const n of chain) {
            const c = parseColor(win.getComputedStyle(n).backgroundColor);
            if (c && c[3] > 0) acc = blend(c, acc);
          }
          return acc;
        };
        const contrastFailures = [];
        const overflowFailures = [];
        const pr = panel.getBoundingClientRect();
        if (pr.left < -1 || pr.top < -1 || pr.right > win.innerWidth + 1 || pr.bottom > win.innerHeight + 1) {
          overflowFailures.push({ selector: ".panel", reason: "out-of-viewport" });
        }
        for (const el of panel.querySelectorAll("*")) {
          if (el.disabled || el.hidden || el.getAttribute("aria-hidden") === "true") continue;
          const r = el.getBoundingClientRect();
          if (r.width <= 0 || r.height <= 0) continue;
          const cs = win.getComputedStyle(el);
          if (cs.display === "none" || cs.visibility === "hidden" || parseFloat(cs.opacity) === 0) continue;
          if (el.tagName === "BUTTON" && (r.right > pr.right + 1.5 || r.left < pr.left - 1.5)) {
            overflowFailures.push({ selector: el.className || el.tagName, reason: "clipped-in-panel" });
          }
          let text = "";
          for (const ch of el.childNodes) {
            if (ch.nodeType === 3 && ch.nodeValue.trim()) { text = ch.nodeValue.trim(); break; }
          }
          if (!text) continue;
          const bg = bgOf(el);
          const fgRaw = parseColor(cs.color);
          if (!fgRaw) continue;
          const fg = blend(fgRaw, bg);
          const ratio = cr(fg, bg);
          const size = parseFloat(cs.fontSize) || 14;
          const weight = parseInt(cs.fontWeight, 10) || 400;
          const req = size >= 24 || (size >= 18.66 && weight >= 700) ? 3.0 : 4.5;
          if (ratio + 0.01 < req) {
            contrastFailures.push({
              selector: el.tagName.toLowerCase() + (el.className ? "." + String(el.className).trim().replace(/\\s+/g, ".") : ""),
              text: text.slice(0, 32),
              ratio: Number(ratio.toFixed(2)),
              required: req,
            });
          }
        }
        return { contrastFailures, overflowFailures };
      }`,
    })) as { result: { value: { contrastFailures: unknown[]; overflowFailures: unknown[] } } };
    expect(result.value.overflowFailures, `chrome panel ${label} overflow`).toEqual([]);
    expect(result.value.contrastFailures, `chrome panel ${label} contrast`).toEqual([]);
  } finally {
    await cdp.detach().catch(() => {});
  }
}

test.describe("Chrome Extension Popup & Closed-Shadow Visual Invariants", () => {
  test("popup meets WCAG AA contrast and overflow invariants (idle, paused, AI notice, offline)", async ({
    extensionContext,
    extensionBackend,
    fixtureServer,
    openPopupForUrl,
  }) => {
    const targetUrl = `${fixtureServer.url}/field-page.html`;
    const fieldPage = await extensionContext.newPage();
    await fieldPage.goto(targetUrl);

    const popup = await openPopupForUrl(targetUrl);
    await expect(popup.locator("#lex-status")).toHaveAttribute("data-lex-status", "idle");
    await auditPopup(popup, "idle");

    await popup.locator("#pause-proofreading").check();
    await expect(popup.locator("#lex-status")).toHaveAttribute("data-lex-status", "disabled");
    await auditPopup(popup, "paused");
    await popup.locator("#pause-proofreading").uncheck();

    extensionBackend.setAiStatus({
      models_ready: { "2b": false, "0.8b": false, quality: false },
      active_backend: "none",
      active_model_key: null,
    });
    const aiPopup = await openPopupForUrl(targetUrl);
    await expect(aiPopup.locator("#ai-setup-notice")).toBeVisible();
    await auditPopup(aiPopup, "ai-setup-notice");
    await aiPopup.close();

    extensionBackend.setOffline(true);
    const offlinePopup = await openPopupForUrl(targetUrl);
    await expect(offlinePopup.locator("#lex-status")).toHaveAttribute("data-lex-status", "no-connection");
    await auditPopup(offlinePopup, "offline");
    await offlinePopup.close();
  });

  for (const theme of ["light", "dark"] as const) {
    test(`closed-shadow badge panel passes contrast & overflow on ${theme} host`, async ({
      extensionContext,
      extensionBackend,
      fixtureServer,
    }) => {
      extensionBackend.setMatches([
        {
          token: "errror",
          message: "Possible spelling mistake found.",
          replacements: ["error"],
          category: "TYPOS",
        },
      ]);
      const page = await extensionContext.newPage();
      const suffix = theme === "dark" ? "?theme=dark" : "";
      await page.goto(`${fixtureServer.url}/field-page.html${suffix}`);
      await page.locator("#notes").click();
      await page.keyboard.type("Contrast check errror line.");
      await expect
        .poll(async () => (await findClosedShadowBoxes(page, "badge")).length)
        .toBeGreaterThan(0);
      const [badge] = await findClosedShadowBoxes(page, "badge");
      await page.mouse.click(badge.x, badge.y);
      await expect
        .poll(async () => (await findClosedShadowBoxes(page, "panel")).length)
        .toBeGreaterThan(0);
      await auditClosedPanel(page, `${theme}-host`);
    });
  }
});
