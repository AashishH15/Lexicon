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

  test("Continue shortcut matches physical KeyN when a layout reports another key", async ({
    page,
    viteServer,
  }) => {
    const editor = await openEditorReady(page, viteServer.url);
    await editor.click();
    await page.keyboard.type("Draft sentence.");

    // On AltGr layouts Ctrl+Alt+N reports a layout character (e.g. "ń") in
    // event.key while event.code stays KeyN. The shortcut must still fire.
    await editor.evaluate((el) => {
      el.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "ń",
          code: "KeyN",
          ctrlKey: true,
          altKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });

    const ghost = editor.locator(".lex-continue-ghost");
    await expect(ghost).toContainText("and clear structure.");
  });

  test("sidebar Continue then Escape dismisses the ghost without inserting", async ({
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
  });
});
