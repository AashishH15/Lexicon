import { openEditorReady, toolButton } from "../../fixtures/editor";
import { expect, test } from "../../fixtures/frontend";

test.describe("Continue sidebar focus", () => {
  test("sidebar Continue returns focus to the editor so Tab accepts the ghost", async ({
    page,
    viteServer,
  }) => {
    const editor = await openEditorReady(page, viteServer.url);
    await editor.click();
    await page.keyboard.type("Draft sentence.");

    // Click the left-rail Continue — this is the path that used to leave
    // focus on the button. /continue already keeps focus in the editor.
    await toolButton(page, "Continue").click();
    const ghost = editor.locator(".lex-continue-ghost");
    await expect(ghost).toContainText("and clear structure.");

    // Focus must already be back on .ProseMirror. Tab is handled by the
    // ContinueGhost plugin; if focus stayed on the button, Tab does nothing
    // useful here, and clicking the editor would clear the ghost via selectionSet.
    await expect(editor).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(ghost).toHaveCount(0);
    await expect(editor).toContainText(/Draft sentence\.\s*and clear structure\./);
  });

  test("sidebar Continue then Escape dismisses the ghost without inserting and offers Restore", async ({
    page,
    viteServer,
  }) => {
    const editor = await openEditorReady(page, viteServer.url);
    await editor.click();
    await page.keyboard.type("Draft sentence.");
    await toolButton(page, "Continue").click();

    const ghost = editor.locator(".lex-continue-ghost");
    await expect(ghost).toContainText("and clear structure.");
    await expect(editor).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(ghost).toHaveCount(0);
    await expect(editor).not.toContainText("and clear structure.");

    const toast = page.locator('[data-testid="continue-dismiss-toast"]');
    await expect(toast).toBeVisible();
    await toast.getByRole("button", { name: "Restore Continue preview" }).click();
    await expect(toast).toHaveCount(0);
    await expect(ghost).toContainText("and clear structure.");
    await expect(editor).toBeFocused();
  });

  test("clicking elsewhere in the editor dismisses the ghost, keeps Ctrl+Z pure undo, and allows Restore", async ({
    page,
    viteServer,
  }) => {
    const editor = await openEditorReady(page, viteServer.url);
    await editor.click();
    await page.keyboard.type("Draft sentence.");
    await toolButton(page, "Continue").click();

    const ghost = editor.locator(".lex-continue-ghost");
    await expect(ghost).toContainText("and clear structure.");
    const box = (await editor.boundingBox())!;
    await page.mouse.click(box.x + 20, box.y + 15);

    await expect(ghost).toHaveCount(0);
    const toast = page.locator('[data-testid="continue-dismiss-toast"]');
    await expect(toast).toBeVisible();

    await toast.getByRole("button", { name: "Restore Continue preview" }).click();
    await expect(toast).toHaveCount(0);
    await expect(ghost).toContainText("and clear structure.");
    await expect(editor).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(ghost).toHaveCount(0);
    await expect(editor).toContainText(/Draft sentence\.\s*and clear structure\./);
  });

  test("Ctrl+Z after click dismissal undoes document text instead of restoring the ghost, and clears the stale toast", async ({
    page,
    viteServer,
  }) => {
    const editor = await openEditorReady(page, viteServer.url);
    await editor.click();
    await page.keyboard.type("Draft sentence.");
    await toolButton(page, "Continue").click();

    const ghost = editor.locator(".lex-continue-ghost");
    await expect(ghost).toContainText("and clear structure.");
    const box = (await editor.boundingBox())!;
    await page.mouse.click(box.x + 20, box.y + 15);

    const toast = page.locator('[data-testid="continue-dismiss-toast"]');
    await expect(ghost).toHaveCount(0);
    await expect(toast).toBeVisible();

    await page.keyboard.press("Control+z");
    await expect(ghost).toHaveCount(0);
    await expect(toast).toHaveCount(0);
    await expect(editor).toHaveText("");
  });

  test("typing after dismissal clears the stale Restore toast", async ({
    page,
    viteServer,
  }) => {
    const editor = await openEditorReady(page, viteServer.url);
    await editor.click();
    await page.keyboard.type("Draft sentence.");
    await toolButton(page, "Continue").click();

    const ghost = editor.locator(".lex-continue-ghost");
    await expect(ghost).toContainText("and clear structure.");
    await page.keyboard.press("Escape");

    const toast = page.locator('[data-testid="continue-dismiss-toast"]');
    await expect(toast).toBeVisible();
    await page.keyboard.type(" Extra");
    await expect(toast).toHaveCount(0);
  });
});
