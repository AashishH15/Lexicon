import type { Page } from "@playwright/test";
import { expect, test } from "../../fixtures/frontend";
import { openEditorReady } from "../../fixtures/editor";

function makeDrafts(lockedCount: number, unlockedCount: number) {
  const locked = Array.from({ length: lockedCount }, (_, i) => ({
    id: i + 1,
    type: "draft",
    html: `<p>Locked draft ${i + 1}</p>`,
    text: `Locked draft ${i + 1}`,
    timestamp: 1000 + i,
    wordCount: 3,
    charCount: 15,
    locked: true,
  }));
  const unlocked = Array.from({ length: unlockedCount }, (_, i) => ({
    id: 100 + i,
    type: "draft",
    html: `<p>Unlocked draft ${i + 1}</p>`,
    text: `Unlocked draft ${i + 1}`,
    timestamp: 2000 + i,
    wordCount: 3,
    charCount: 17,
    locked: false,
  }));
  return [...locked, ...unlocked];
}

function makeTransforms(lockedCount: number, unlockedCount: number) {
  const locked = Array.from({ length: lockedCount }, (_, i) => ({
    id: i + 1,
    type: "transform",
    tool: "Rewrite",
    sourceText: `Source ${i + 1}`,
    resultText: `Result ${i + 1}`,
    from: 1,
    to: 9,
    timestamp: 1000 + i,
    locked: true,
  }));
  const unlocked = Array.from({ length: unlockedCount }, (_, i) => ({
    id: 100 + i,
    type: "transform",
    tool: "Rewrite",
    sourceText: `Unlocked source ${i + 1}`,
    resultText: `Unlocked result ${i + 1}`,
    from: 1,
    to: 17,
    timestamp: 2000 + i,
    locked: false,
  }));
  return [...locked, ...unlocked];
}

async function seedIndexedDbDraftHistory(page: Page, drafts: unknown[]) {
  await page.evaluate(async (entries) => {
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open("lexicon_storage", 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains("kv")) {
          req.result.createObjectStore("kv", { keyPath: "key" });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction("kv", "readwrite");
        tx.objectStore("kv").put({
          key: "lexicon:document_history",
          value: entries,
          updatedAt: Date.now(),
        });
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      };
      req.onerror = () => reject(req.error);
    });
  }, drafts);
}

test.describe("History lock limit (#24)", () => {
  test("keeps 5 latest unlocked drafts and warns when 20 drafts are locked", async ({
    page,
    viteServer,
  }) => {
    await page.addInitScript(() => {
      localStorage.setItem("lexicon:auto_draft_mode", "false");
    });
    const editor = await openEditorReady(page, viteServer.url);
    await seedIndexedDbDraftHistory(page, makeDrafts(20, 5));
    await page.reload();
    await expect(editor).toBeVisible();

    await editor.click();
    await page.keyboard.type("Twenty-sixth saved snapshot");

    await page.locator('button[aria-label="Open settings"]').click();
    const dialog = page.locator(
      'div[role="dialog"][aria-labelledby="settings-title"]',
    );
    await dialog.getByRole("button", { name: "History & Drafts" }).click();
    await dialog.getByRole("button", { name: "Save current draft" }).click();

    await expect(dialog).toContainText("Twenty-sixth saved snapshot");
    await expect(dialog.locator('[role="status"]')).toContainText(
      /20 locked drafts/i,
    );
    const lockButtons = dialog.locator('button[aria-label="Lock this draft"]');
    await expect(lockButtons).toHaveCount(5);
    for (let i = 0; i < 5; i++) {
      await expect(lockButtons.nth(i)).toBeDisabled();
    }
  });

  test("caps locked drafts at 20 and re-enables locking after an unlock", async ({
    page,
    viteServer,
  }) => {
    await openEditorReady(page, viteServer.url);
    await seedIndexedDbDraftHistory(page, makeDrafts(20, 1));
    await page.reload();

    await page.locator('button[aria-label="Open settings"]').click();
    const dialog = page.locator(
      'div[role="dialog"][aria-labelledby="settings-title"]',
    );
    await dialog.getByRole("button", { name: "History & Drafts" }).click();

    await expect(dialog.locator('[role="status"]')).toContainText(
      /20 locked drafts/i,
    );
    const lockButton = dialog.locator('button[aria-label="Lock this draft"]');
    await expect(lockButton).toBeDisabled();

    await dialog.locator('button[aria-label="Unlock this draft"]').first().click();
    await expect(lockButton).toHaveCount(2);
    await expect(lockButton.nth(0)).toBeEnabled();
    await expect(lockButton.nth(1)).toBeEnabled();
    await expect(dialog.locator('[role="status"]')).toHaveCount(0);
  });

  test("caps locked AI generations at 20 and re-enables locking after an unlock", async ({
    page,
    viteServer,
  }) => {
    await page.addInitScript((entries) => {
      localStorage.setItem("lexicon:aiSetupDone", "true");
      localStorage.setItem(
        "lexicon:transform_history",
        JSON.stringify(entries),
      );
    }, makeTransforms(20, 1));

    await page.goto(viteServer.url);
    await expect(page.locator(".ProseMirror")).toBeVisible();

    await page.locator('button[aria-label="Open settings"]').click();
    const dialog = page.locator(
      'div[role="dialog"][aria-labelledby="settings-title"]',
    );
    await dialog.getByRole("button", { name: "History & Drafts" }).click();
    await dialog.getByRole("button", { name: /AI Generations/ }).click();

    await expect(dialog.locator('[role="status"]')).toContainText(
      /20 locked generations/i,
    );
    const lockButton = dialog.locator('button[aria-label="Lock this generation"]');
    await expect(lockButton).toBeDisabled();

    await dialog
      .locator('button[aria-label="Unlock this generation"]')
      .first()
      .click();
    await expect(lockButton).toHaveCount(2);
    await expect(lockButton.nth(0)).toBeEnabled();
    await expect(lockButton.nth(1)).toBeEnabled();
    await expect(dialog.locator('[role="status"]')).toHaveCount(0);
  });
});
