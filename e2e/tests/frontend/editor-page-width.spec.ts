import type { Page } from "@playwright/test";
import { expect, mockTauriIpc, test } from "../../fixtures/frontend";

async function openApp(
  page: Page,
  url: string,
  viewport: { width: number; height: number },
) {
  await page.setViewportSize(viewport);
  await mockTauriIpc(page);
  await page.addInitScript(() => {
    localStorage.setItem("lexicon:aiSetupDone", "true");
  });
  await page.goto(url);
  await expect(page.locator(".ProseMirror")).toBeVisible();
}

async function pageMetrics(page: Page) {
  return page.evaluate(() => {
    const surround = document.querySelector(".lex-editor-surround");
    const pageEl = document.querySelector(".lex-page-wrapper");
    if (!surround || !pageEl) {
      throw new Error("Editor layout is not mounted");
    }
    const s = surround.getBoundingClientRect();
    const p = pageEl.getBoundingClientRect();
    return {
      surroundWidth: s.width,
      pageWidth: p.width,
      leftGap: p.left - s.left,
      rightGap: s.right - p.right,
    };
  });
}

test.describe("Editor page width", () => {
  test("caps the page width between 700px and 800px and centers it in a wide window", async ({
    page,
    viteServer,
  }) => {
    await openApp(page, viteServer.url, { width: 1920, height: 1000 });

    const metrics = await pageMetrics(page);
    expect(metrics.surroundWidth).toBeGreaterThan(900);
    expect(metrics.pageWidth).toBeGreaterThanOrEqual(700);
    expect(metrics.pageWidth).toBeLessThanOrEqual(800);
    expect(Math.abs(metrics.leftGap - metrics.rightGap)).toBeLessThanOrEqual(1);
  });
});
