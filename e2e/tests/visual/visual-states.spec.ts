import { expect, test } from "../../fixtures/frontend";

test.describe("Visual Regression Snapshots", () => {
  test.beforeEach(async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.addInitScript(() => {
      localStorage.setItem("lexicon:aiSetupDone", "true");
    });
  });

  test("renders clean editor layout and proofread issue cards consistently", async ({
    page,
    viteServer,
  }) => {
    await page.goto(viteServer.url);
    const editor = page.locator(".ProseMirror");
    await expect(editor).toBeVisible();
    await expect(page).toHaveScreenshot("editor-idle.png", {
      mask: [page.locator('[data-testid="analysis-tip"]')],
    });

    await editor.click();
    await page.keyboard.type("Sentence with errror and They is broken.");
    await page
      .locator('nav[aria-label="Tool actions"] button')
      .filter({ hasText: /^Proofread/ })
      .click();
    await expect(page.locator('[data-lex-status="issues"]')).toBeVisible();
    await expect(page).toHaveScreenshot("editor-proofread-issues.png");
  });

  test("renders Settings Hardware panel cleanly", async ({ page, viteServer }) => {
    await page.goto(viteServer.url);
    await page.locator('button[aria-label="Open settings"]').click();
    const dialog = page.locator(
      'div[role="dialog"][aria-labelledby="settings-title"]',
    );
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Hardware" }).click();
    await expect(dialog).toContainText("Playwright Virtual CPU");
    await expect(dialog).toHaveScreenshot("settings-hardware.png");
  });
});
