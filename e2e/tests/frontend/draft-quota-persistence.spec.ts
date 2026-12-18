import { expect, test } from "../../fixtures/frontend";
import { importFile, openEditorReady } from "../../fixtures/editor";

test.describe("Draft Quota & Base64 Image Persistence (#24A)", () => {
  test("preserves documents with oversized base64 images beyond localStorage quota across reload", async ({
    page,
    viteServer,
  }) => {
    const editor = await openEditorReady(page, viteServer.url);

    // Exceed Chromium's ~5 MB per-origin localStorage limit via a large base64 PNG URI.
    const largePayload = "A".repeat(5_600_000);
    const htmlWithLargeImage = `<!doctype html><html><body><p>Before oversized image</p><img src="data:image/png;base64,iVBORw0KGgo=${largePayload}" alt="large-test"></body></html>`;

    await importFile(page, {
      name: "large-image-draft.html",
      mimeType: "text/html",
      buffer: Buffer.from(htmlWithLargeImage, "utf8"),
    });

    await expect(editor).toContainText("Before oversized image");
    await expect(editor.locator('img[src^="data:image/png;base64,"]')).toHaveCount(1);

    await editor.click();
    await page.keyboard.press("End");
    await page.keyboard.type(" Preserved beyond localStorage quota.");
    await expect(editor).toContainText("Preserved beyond localStorage quota.");

    // Give the async IndexedDB write queue time to commit before reload.
    await page.waitForTimeout(250);
    await page.reload();

    const reloadedEditor = page.locator(".ProseMirror");
    await expect(reloadedEditor).toBeVisible();
    await expect(reloadedEditor).toContainText("Before oversized image");
    await expect(reloadedEditor).toContainText(
      "Preserved beyond localStorage quota.",
    );
    await expect(
      reloadedEditor.locator('img[src^="data:image/png;base64,"]'),
    ).toHaveCount(1);
    await expect(page.locator('[role="alert"]')).toHaveCount(0);
  });

  test("shows a visible storage quota alert instead of failing silently when persistence is blocked", async ({
    page,
    viteServer,
  }) => {
    await page.addInitScript(() => {
      localStorage.setItem("lexicon:aiSetupDone", "true");
      const origSetItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key === "lexicon:document") {
          throw new DOMException("QuotaExceededError", "QuotaExceededError");
        }
        return origSetItem.call(this, key, value);
      };
      Object.defineProperty(window, "indexedDB", {
        configurable: true,
        get() {
          return undefined;
        },
      });
    });

    await page.goto(viteServer.url);
    const editor = page.locator(".ProseMirror");
    await expect(editor).toBeVisible();

    await editor.click();
    await page.keyboard.type("Edits that cannot persist");

    const alert = page.locator('[role="alert"]');
    await expect(alert).toBeVisible();
    await expect(alert).toContainText(/storage|quota|save|export/i);
  });
});
