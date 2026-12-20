import type { Page } from "@playwright/test";
import { expect, test } from "../../fixtures/frontend";
import { openEditorReady, toolButton } from "../../fixtures/editor";

async function openTransformHistory(page: Page) {
  await page.locator('button[aria-label="Open settings"]').click();
  const dialog = page.locator(
    'div[role="dialog"][aria-labelledby="settings-title"]',
  );
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "History & Drafts" }).click();
  await dialog.getByRole("button", { name: /AI Generations/ }).click();
  return dialog;
}

test.describe("Stale-offset transform reapplication (#24B)", () => {
  test("relocates a transform history entry cleanly after text is inserted earlier", async ({
    page,
    viteServer,
    backendMocks,
  }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(String(err)));

    const editor = await openEditorReady(page, viteServer.url);
    await editor.click();
    await page.keyboard.type("Change this target.");
    await page.keyboard.press("Shift+Home");
    await toolButton(page, "Rewrite").click();

    await expect
      .poll(
        () => backendMocks.requests.filter((r) => r.path === "/transform").length,
      )
      .toBe(1);

    // Prepend text so the recorded history offsets shift right.
    await editor.click();
    await page.keyboard.press("Control+Home");
    await page.keyboard.type("Inserted intro paragraph. ");
    await expect(editor).toContainText(
      "Inserted intro paragraph. Change this target.",
    );

    const dialog = await openTransformHistory(page);
    await dialog.locator('button[aria-label="Re-apply to editor"]').click();
    await dialog.locator('button[aria-label="Close settings"]').click();

    await expect(editor).toContainText("Inserted intro paragraph.");
    await expect(editor).toContainText("Improved: Change this target.");
    await expect(editor).not.toContainText("Change this target. Improved");
    expect(pageErrors).toEqual([]);
  });

  test("prompts safely instead of throwing when reapplying history past the end of a shortened draft", async ({
    page,
    viteServer,
    backendMocks,
  }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(String(err)));

    const editor = await openEditorReady(page, viteServer.url);
    await editor.click();
    await page.keyboard.type("First sentence. Second sentence to rewrite.");
    await page.keyboard.press("Shift+Home");
    await toolButton(page, "Rewrite").click();

    await expect
      .poll(
        () => backendMocks.requests.filter((r) => r.path === "/transform").length,
      )
      .toBe(1);

    // Replace draft with much shorter text so stored offsets are out of bounds.
    await editor.click();
    await page.keyboard.press("Control+a");
    await page.keyboard.type("Short.");
    await expect(editor).toHaveText("Short.");

    const dialog = await openTransformHistory(page);
    await dialog.locator('button[aria-label="Re-apply to editor"]').click();

    const confirmDialog = page.locator(
      'div[role="dialog"][aria-labelledby="confirm-title"]',
    );
    await expect(confirmDialog).toBeVisible();
    await expect(confirmDialog).toContainText("Original Passage Not Found");
    await confirmDialog.getByRole("button", { name: "Cancel" }).click();
    await dialog.locator('button[aria-label="Close settings"]').click();

    await expect(editor).toHaveText("Short.");
    expect(pageErrors).toEqual([]);
  });

  test("prompts safely when offsets shifted and multiple identical matches exist", async ({
    page,
    viteServer,
    backendMocks,
  }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(String(err)));

    const editor = await openEditorReady(page, viteServer.url);
    await editor.click();
    await page.keyboard.type("Duplicate line.");
    await page.keyboard.press("Enter");
    await page.keyboard.type("Duplicate line.");
    await page.keyboard.press("Shift+Home");
    await toolButton(page, "Rewrite").click();

    await expect
      .poll(
        () => backendMocks.requests.filter((r) => r.path === "/transform").length,
      )
      .toBe(1);

    // Shift both copies so the saved range no longer points at either copy.
    await editor.click();
    await page.keyboard.press("Control+Home");
    await page.keyboard.type("Shift. ");

    const dialog = await openTransformHistory(page);
    await dialog.locator('button[aria-label="Re-apply to editor"]').click();

    const confirmDialog = page.locator(
      'div[role="dialog"][aria-labelledby="confirm-title"]',
    );
    await expect(confirmDialog).toBeVisible();
    await expect(confirmDialog).toContainText("Multiple Matches Found");
    await confirmDialog.getByRole("button", { name: "Cancel" }).click();
    await dialog.locator('button[aria-label="Close settings"]').click();

    await expect(editor).toContainText("Shift. Duplicate line.");
    await expect(editor).not.toContainText("Improved:");
    expect(pageErrors).toEqual([]);
  });

  test("relocates an open TransformCard when earlier text changed before clicking Apply", async ({
    page,
    viteServer,
    backendMocks,
  }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(String(err)));

    const editor = await openEditorReady(page, viteServer.url);
    await editor.click();
    await page.keyboard.type("Keep this.");
    await page.keyboard.press("Enter");
    await page.keyboard.type("Change that.");
    await page.keyboard.press("Shift+Home");
    await toolButton(page, "Summary").click();

    await expect
      .poll(
        () => backendMocks.requests.filter((r) => r.path === "/transform").length,
      )
      .toBe(1);

    await editor.click();
    await page.keyboard.press("Control+Home");
    await page.keyboard.type("Prefix paragraph. ");

    await page.locator('button[aria-label="Replace selection"]').click();
    await expect(editor).toContainText("Prefix paragraph. Keep this.");
    await expect(editor).toContainText("Improved: Change that.");
    expect(pageErrors).toEqual([]);
  });
});
