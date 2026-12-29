import type { Page } from "@playwright/test";
import { openEditorReady, toolButton } from "../../fixtures/editor";
import { expect, test } from "../../fixtures/frontend";

async function openAiGenerationsHistory(page: Page) {
  await page.locator('button[aria-label="Open settings"]').click();
  const dialog = page.locator(
    'div[role="dialog"][aria-labelledby="settings-title"]',
  );
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "History & Drafts" }).click();
  await dialog.getByRole("button", { name: /AI Generations/ }).click();
  return dialog;
}

async function readStoredTransformHistory(page: Page) {
  return page.evaluate(async () => {
    return new Promise<Array<Record<string, unknown>>>((resolve) => {
      const req = indexedDB.open("lexicon_storage", 1);
      req.onerror = () => resolve([]);
      req.onsuccess = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains("kv")) {
          db.close();
          resolve([]);
          return;
        }
        const tx = db.transaction("kv", "readonly");
        const getReq = tx.objectStore("kv").get("lexicon:transform_history");
        getReq.onsuccess = () => {
          const val = getReq.result?.value;
          resolve(Array.isArray(val) ? val : []);
        };
        getReq.onerror = () => resolve([]);
        tx.oncomplete = () => db.close();
      };
    });
  });
}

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

  test("manual Continue logs once on generation with Insert, never duplicates after Restore + Tab, and appends without overwriting selection", async ({
    page,
    viteServer,
  }) => {
    const editor = await openEditorReady(page, viteServer.url);
    await editor.click();
    await page.keyboard.type("Keep this paragraph.");
    await toolButton(page, "Continue").click();

    const ghost = editor.locator(".lex-continue-ghost");
    await expect(ghost).toContainText("and clear structure.");

    // Dismiss via click, Restore, and accept via Tab — must still log only once.
    const box = (await editor.boundingBox())!;
    await page.mouse.click(box.x + 20, box.y + 15);
    await expect(ghost).toHaveCount(0);
    await page
      .locator('[data-testid="continue-dismiss-toast"]')
      .getByRole("button", { name: "Restore Continue preview" })
      .click();
    await expect(ghost).toContainText("and clear structure.");
    await page.keyboard.press("Tab");
    await expect(editor).toContainText(
      /Keep this paragraph\.\s*and clear structure\./,
    );

    // Highlight everything before clicking Insert so a destructive replace would wipe it.
    await page.keyboard.press("Control+a");
    const dialog = await openAiGenerationsHistory(page);
    await expect(dialog.getByRole("button", { name: /AI Generations/ })).toContainText("1");
    await expect(dialog).toContainText("Continue");
    await expect(dialog).toContainText("Keep this paragraph.");
    await expect(dialog).toContainText("and clear structure.");
    const insertBtn = dialog.locator('button[aria-label="Insert at cursor"]');
    await expect(insertBtn).toHaveCount(1);
    await expect(insertBtn).toHaveText("Insert");
    await expect(dialog.locator('button[aria-label="Re-apply to editor"]')).toHaveCount(0);

    // Copy and lock controls work on Continue entries.
    const copyBtn = dialog.locator('button[aria-label="Copy output"]');
    await copyBtn.click();
    await expect(copyBtn).toContainText("Copied");
    await dialog.locator('button[aria-label="Lock this generation"]').click();
    await expect(dialog.locator('button[aria-label="Unlock this generation"]')).toHaveCount(1);

    // Insert appends at selection.to without replacing the highlighted text and leaves Settings open.
    await insertBtn.click();
    await expect(dialog).toBeVisible();
    await dialog.locator('button[aria-label="Close settings"]').click();
    await expect(editor).toContainText(
      /Keep this paragraph\.\s*and clear structure\.\s*and clear structure\./,
    );
    await expect(editor.locator("p")).toHaveCount(1);
    await expect(editor.locator("p").first()).toHaveText(
      "Keep this paragraph. and clear structure. and clear structure.",
    );

    const stored = await readStoredTransformHistory(page);
    expect(stored).toHaveLength(1);
    expect(stored[0].tool).toBe("Continue");
    expect(stored[0].mode).toBe("insert");
    expect(stored[0].sourceText).toBe("Keep this paragraph.");
    expect(stored[0].resultText).toBe(" and clear structure.");
  });

  test("opening Settings hides an active Restore toast so it never floats over modals", async ({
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
    await expect(
      page.locator('[data-testid="continue-dismiss-announcer"]'),
    ).toHaveText("Continue preview dismissed.");

    await page.locator('button[aria-label="Open settings"]').click();
    const dialog = page.locator(
      'div[role="dialog"][aria-labelledby="settings-title"]',
    );
    await expect(dialog).toBeVisible();
    await expect(toast).toHaveCount(0);

    await dialog.locator('button[aria-label="Close settings"]').click();
    await expect(toast).toHaveCount(0);
  });

  test("focusing the Restore toast pauses auto-dismiss and blurring resumes it", async ({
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
    const restoreBtn = toast.getByRole("button", {
      name: "Restore Continue preview",
    });
    const closeBtn = toast.getByRole("button", {
      name: "Dismiss restore notice",
    });

    // Focus Restore and move focus to × inside the toast — timer must remain paused past 6s.
    await restoreBtn.focus();
    await page.waitForTimeout(3500);
    await closeBtn.focus();
    await page.waitForTimeout(3500);
    await expect(toast).toBeVisible();

    // Blur out of the toast — timer resumes and auto-dismisses after ~6s.
    await editor.focus();
    await expect(toast).toHaveCount(0, { timeout: 8000 });
  });

  test("Auto Continue does not log on generation or dismiss, and logs once when accepted after Restore", async ({
    page,
    viteServer,
  }) => {
    await page.addInitScript(() => {
      localStorage.setItem("lexicon:continueAuto", "true");
      localStorage.setItem("lexicon:continueIdleSeconds", "1");
    });
    const editor = await openEditorReady(page, viteServer.url);
    await editor.click();
    await page.keyboard.type("Auto draft context.");

    const ghost = editor.locator(".lex-continue-ghost");
    await expect(ghost).toContainText("and clear structure.");
    expect(await readStoredTransformHistory(page)).toHaveLength(0);

    // Dismiss and verify still unlogged.
    const box = (await editor.boundingBox())!;
    await page.mouse.click(box.x + 20, box.y + 15);
    await expect(ghost).toHaveCount(0);
    expect(await readStoredTransformHistory(page)).toHaveLength(0);

    // Restore — still unlogged until accepted.
    await page
      .locator('[data-testid="continue-dismiss-toast"]')
      .getByRole("button", { name: "Restore Continue preview" })
      .click();
    await expect(ghost).toContainText("and clear structure.");
    expect(await readStoredTransformHistory(page)).toHaveLength(0);

    // Accept via Tab — must log exactly once with the original prompt context.
    await page.keyboard.press("Tab");
    await expect(ghost).toHaveCount(0);
    await expect
      .poll(async () => (await readStoredTransformHistory(page)).length)
      .toBe(1);
    const stored = await readStoredTransformHistory(page);
    expect(stored[0].tool).toBe("Continue");
    expect(stored[0].mode).toBe("insert");
    expect(stored[0].sourceText).toBe("Auto draft context.");
    expect(stored[0].resultText).toBe(" and clear structure.");
  });

  test("adds a leading space on Tab and AI Generations Insert and undoes only Continue within 500ms", async ({
    page,
    viteServer,
  }) => {
    await page.route(
      (url) =>
        url.hostname === "127.0.0.1" &&
        (url.port === "8000" || url.port === "18000") &&
        url.pathname === "/transform",
      async (route) => {
        const req = route.request();
        const origin = req.headers()["origin"] || "*";
        const corsHeaders = {
          "access-control-allow-origin": origin,
          "access-control-allow-methods": "GET, POST, OPTIONS",
          "access-control-allow-headers": "Authorization, Content-Type",
          vary: "Origin",
        };
        if (req.method() === "OPTIONS") {
          await route.fulfill({ status: 204, headers: corsHeaders });
          return;
        }
        await route.fulfill({
          status: 200,
          headers: corsHeaders,
          contentType: "application/json",
          body: JSON.stringify({ text: "And more." }),
        });
      },
    );

    const editor = await openEditorReady(page, viteServer.url);
    await editor.click();
    await page.keyboard.type("Draft.");
    await toolButton(page, "Continue").click();

    const ghost = editor.locator(".lex-continue-ghost");
    await expect(ghost).toContainText(" And more.");
    await page.keyboard.press("Tab");
    await expect(editor.locator("p").first()).toHaveText("Draft. And more.");

    await page.keyboard.press("Control+z");
    await expect(editor.locator("p").first()).toHaveText("Draft.");

    const dialog = await openAiGenerationsHistory(page);
    await dialog.locator('button[aria-label="Insert at cursor"]').click();
    await dialog.locator('button[aria-label="Close settings"]').click();
    await expect(editor.locator("p").first()).toHaveText("Draft. And more.");
  });
});
