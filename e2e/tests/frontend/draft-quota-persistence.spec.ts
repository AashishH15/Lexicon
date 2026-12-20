import { expect, test } from "../../fixtures/frontend";
import { importFile, openEditorReady, toolButton } from "../../fixtures/editor";

test.describe("Draft Quota & Base64 Image Persistence (#24A)", () => {
  test("preserves documents with oversized base64 images beyond localStorage quota across reload", async ({
    page,
    viteServer,
  }) => {
    const editor = await openEditorReady(page, viteServer.url);

    // Exceed Chromium's ~5 MB per-origin localStorage limit via a large base64 PNG URI.
    const largePayload = "A".repeat(5_600_000);
    const htmlWithLargeImage = `<!doctype html><html><body><p>Before oversized image</p><img src="data:image/png;base64,iVBORw0KGgo=${largePayload}" alt="large-test"><p>After oversized image</p></body></html>`;

    await importFile(page, {
      name: "large-image-draft.html",
      mimeType: "text/html",
      buffer: Buffer.from(htmlWithLargeImage, "utf8"),
    });

    await expect(editor).toContainText("Before oversized image");
    await expect(editor).toContainText("After oversized image");
    await expect(editor.locator('img[src^="data:image/png;base64,"]')).toHaveCount(1);

    // Move caret into the trailing paragraph before typing so an atom NodeSelection
    // on the imported <img> cannot be replaced by keystrokes.
    await editor.locator("p", { hasText: "After oversized image" }).click();
    await page.keyboard.press("End");
    await page.keyboard.type(" Preserved beyond localStorage quota.");
    await expect(editor).toContainText("Preserved beyond localStorage quota.");
    await expect(editor.locator('img[src^="data:image/png;base64,"]')).toHaveCount(1);

    // Give the async IndexedDB write queue time to commit before reload.
    await page.waitForTimeout(250);
    await page.reload();

    const reloadedEditor = page.locator(".ProseMirror");
    await expect(reloadedEditor).toBeVisible();
    await expect(reloadedEditor).toContainText("Before oversized image");
    await expect(reloadedEditor).toContainText("After oversized image");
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

  test("migrates AI generation history from localStorage into IndexedDB across reload", async ({
    page,
    viteServer,
    backendMocks,
  }) => {
    const legacy = [
      {
        id: 77,
        type: "transform",
        tool: "Rewrite",
        sourceText: "Legacy transform input",
        resultText: "Legacy transform output",
        from: 1,
        to: 23,
        timestamp: 1000,
      },
    ];
    await page.addInitScript((entries) => {
      localStorage.setItem("lexicon:aiSetupDone", "true");
      localStorage.setItem(
        "lexicon:transform_history",
        JSON.stringify(entries),
      );
    }, legacy);

    await page.goto(viteServer.url);
    const editor = page.locator(".ProseMirror");
    await expect(editor).toBeVisible();
    await expect(toolButton(page, "Rewrite")).toBeEnabled();

    // Migration clears the legacy localStorage key once IndexedDB commits.
    await expect
      .poll(() =>
        page.evaluate(() => localStorage.getItem("lexicon:transform_history")),
      )
      .toBeNull();

    await editor.click();
    await page.keyboard.type("Fresh rewrite target.");
    await page.keyboard.press("Shift+Home");
    await toolButton(page, "Rewrite").click();
    await expect
      .poll(
        () => backendMocks.requests.filter((r) => r.path === "/transform").length,
      )
      .toBe(1);
    await page.waitForTimeout(250);

    await page.reload();
    await page.locator('button[aria-label="Open settings"]').click();
    const dialog = page.locator(
      'div[role="dialog"][aria-labelledby="settings-title"]',
    );
    await dialog.getByRole("button", { name: "History & Drafts" }).click();
    await dialog.getByRole("button", { name: /AI Generations/ }).click();
    await expect(dialog).toContainText("Legacy transform output");
    await expect(dialog).toContainText("Improved: Fresh rewrite target.");
    await expect
      .poll(() =>
        page.evaluate(() => localStorage.getItem("lexicon:transform_history")),
      )
      .toBeNull();
  });

  test("shows a visible storage alert when AI generation history cannot persist", async ({
    page,
    viteServer,
    backendMocks,
  }) => {
    await page.addInitScript(() => {
      localStorage.setItem("lexicon:aiSetupDone", "true");
      const origSetItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key === "lexicon:transform_history") {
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
    await expect(toolButton(page, "Rewrite")).toBeEnabled();

    await editor.click();
    await page.keyboard.type("Sentence to rewrite.");
    await page.keyboard.press("Shift+Home");
    await toolButton(page, "Rewrite").click();
    await expect
      .poll(
        () => backendMocks.requests.filter((r) => r.path === "/transform").length,
      )
      .toBe(1);

    const alert = page.locator('[role="alert"]');
    await expect(alert).toBeVisible();
    await expect(alert).toContainText(/AI generation history/i);
  });

  test("shows a visible storage alert when draft history cannot persist", async ({
    page,
    viteServer,
  }) => {
    await page.addInitScript(() => {
      localStorage.setItem("lexicon:aiSetupDone", "true");
      localStorage.setItem("lexicon:auto_draft_mode", "false");
      const origSetItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key === "lexicon:document_history") {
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

    const alert = page.locator('[role="alert"]');
    await expect(alert).toBeVisible();
    await expect(alert).toContainText(/draft history/i);
  });
});
