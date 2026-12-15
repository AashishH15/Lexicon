import type { Locator, Page } from "@playwright/test";
import { expect } from "@playwright/test";

/** Open the app with first-run setup skipped and wait until AI tools unlock. */
export async function openEditorReady(page: Page, url: string): Promise<Locator> {
  await page.addInitScript(() => {
    localStorage.setItem("lexicon:aiSetupDone", "true");
  });
  await page.goto(url);
  const editor = page.locator(".ProseMirror");
  await expect(editor).toBeVisible();
  // /ai/status gates the AI tools. A ready Rewrite button proves it resolved.
  await expect(toolButton(page, "Rewrite")).toBeEnabled();
  return editor;
}

/** A sidebar tool button by its exact visible name (Proofread also shows a shortcut hint). */
export function toolButton(page: Page, name: string): Locator {
  const label = name === "Proofread" ? /^Proofread/ : new RegExp(`^${name}$`);
  return page
    .locator('nav[aria-label="Tool actions"] button')
    .filter({ hasText: label });
}

/** Drive Import / Export → Import File… and confirm the overwrite dialog. */
export async function importFile(
  page: Page,
  file: { name: string; mimeType: string; buffer: Buffer },
): Promise<void> {
  await page.locator('button[aria-label="Import / Export"]').click();
  await page.locator('input[type="file"]').setInputFiles(file);
  await page.getByRole("button", { name: "Import File", exact: true }).click();
}