import type { Page } from "@playwright/test";
import { expect, test } from "../../fixtures/frontend";
import { AUDIT_LAYOUT_AND_CONTRAST_FN } from "../../fixtures/visual-invariants.mjs";

interface AuditResult {
  contrastFailures: Array<Record<string, unknown>>;
  uiContrastFailures: Array<Record<string, unknown>>;
  overflowFailures: Array<Record<string, unknown>>;
  skippedCount: number;
}

const PAPER_TEXTURE_KEY = "lexicon:paperTexture";

async function runAudit(
  page: Page,
  options: Record<string, unknown> = {},
): Promise<AuditResult> {
  return page.evaluate(
    ({ src, opts }) => {
      const fn = new Function("doc", "win", "options", `return (${src})(doc, win, options);`);
      return fn(document, window, opts) as AuditResult;
    },
    { src: AUDIT_LAYOUT_AND_CONTRAST_FN, opts: options },
  );
}

async function openWithTexture(
  page: Page,
  url: string,
  textureId: string,
  viewport: { width: number; height: number },
) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize(viewport);
  await page.addInitScript(
    ([key, value]) => {
      localStorage.setItem("lexicon:aiSetupDone", "true");
      localStorage.setItem(key, value);
    },
    [PAPER_TEXTURE_KEY, textureId],
  );
  await page.goto(url);
  await expect(page.locator(".ProseMirror")).toBeVisible();
  if (viewport.width < 1200) {
    const showLeft = page.getByRole("button", { name: "Show left panel" });
    if ((await showLeft.getAttribute("tabindex")) === "0") {
      await showLeft.click();
    }
  }
  await expect(
    page
      .locator('nav[aria-label="Tool actions"] button')
      .filter({ hasText: /^Rewrite$/ }),
  ).toBeEnabled();
}

test.describe("Deterministic Theme, Layout & Contrast Invariants", () => {
  for (const textureId of ["plain-white", "dark-slate"] as const) {
    test(`${textureId} editor + Review panel across desktop and narrow viewports`, async ({
      page,
      viteServer,
    }) => {
      const failures: Record<string, AuditResult> = {};
      await openWithTexture(page, viteServer.url, textureId, { width: 1280, height: 800 });
      const editor = page.locator(".ProseMirror");
      await editor.click();
      await page.keyboard.type("Sentence with errror and They is broken.");
      await page
        .locator('nav[aria-label="Tool actions"] button')
        .filter({ hasText: /^Proofread/ })
        .click();
      await expect(page.locator('[data-lex-status="issues"]')).toBeVisible();

      for (const viewport of [
        { width: 1280, height: 800 },
        { width: 1024, height: 720 },
        { width: 900, height: 640 },
      ]) {
        await page.setViewportSize(viewport);
        await page.waitForTimeout(250);
        const result = await runAudit(page, { checkHorizontalClip: true });
        if (
          result.overflowFailures.length ||
          result.contrastFailures.length ||
          result.uiContrastFailures.length
        ) {
          failures[`${textureId}@${viewport.width}x${viewport.height}`] = result;
        }
      }
      expect(failures, `${textureId} editor+review invariants`).toEqual({});
    });

    test(`${textureId} Settings modal tabs at 1280x800`, async ({
      page,
      viteServer,
    }) => {
      const failures: Record<string, AuditResult> = {};
      await openWithTexture(page, viteServer.url, textureId, { width: 1280, height: 800 });
      await page.locator('button[aria-label="Open settings"]').click();
      const dialog = page.locator('div[role="dialog"][aria-labelledby="settings-title"]');
      await expect(dialog).toBeVisible();

      for (const tab of [
        "General",
        "Appearance",
        "Lex's Engine",
        "Your Dictionary",
        "Browser Extensions",
        "Hardware",
      ]) {
        await dialog.getByRole("button", { name: tab, exact: true }).click();
        await page.waitForTimeout(100);
        const result = await runAudit(page, {
          clipSelector: 'div[role="dialog"][aria-labelledby="settings-title"]',
          checkHorizontalClip: true,
        });
        if (
          result.overflowFailures.length ||
          result.contrastFailures.length ||
          result.uiContrastFailures.length
        ) {
          failures[`${textureId}/Settings/${tab}`] = result;
        }
      }
      expect(failures, `${textureId} Settings modal invariants`).toEqual({});
    });
  }

  for (const textureId of ["warm-cream", "linen", "newsprint"] as const) {
    test(`${textureId} contrast sanity at 1280x800`, async ({ page, viteServer }) => {
      await openWithTexture(page, viteServer.url, textureId, { width: 1280, height: 800 });
      const result = await runAudit(page, { checkHorizontalClip: true });
      expect(result.overflowFailures, `${textureId} overflow`).toEqual([]);
      expect(result.contrastFailures, `${textureId} text contrast`).toEqual([]);
      expect(result.uiContrastFailures, `${textureId} UI contrast`).toEqual([]);
    });
  }
});
