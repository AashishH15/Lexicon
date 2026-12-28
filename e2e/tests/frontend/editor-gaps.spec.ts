import type { Page } from "@playwright/test";
import { expect, test } from "../../fixtures/frontend";

async function openReadyEditor(page: Page, url: string) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    localStorage.setItem("lexicon:aiSetupDone", "true");
  });
  await page.goto(url);
  const editor = page.locator(".ProseMirror");
  await expect(editor).toBeVisible();
  await expect(
    page
      .locator('nav[aria-label="Tool actions"] button')
      .filter({ hasText: /^Rewrite$/ }),
  ).toBeEnabled();
  return editor;
}

test.describe("Frontend Editor & Settings Gap Coverage", () => {
  test("inserts a table, performs undo and redo, and applies live Markdown shortcuts", async ({
    page,
    viteServer,
  }) => {
    const editor = await openReadyEditor(page, viteServer.url);
    await editor.click();

    // Live Markdown heading shortcut (# ) and bold (**text**)
    await page.keyboard.type("# Heading via Markdown");
    await expect(editor.locator("h1")).toContainText("Heading via Markdown");

    await page.keyboard.press("Enter");
    await page.keyboard.type("Normal **boldword** tail");
    await expect(editor.locator("strong")).toContainText("boldword");

    // Undo removes the trailing text first, then reverts the bold input rule.
    await page.keyboard.press("Control+z");
    await expect(editor).not.toContainText("tail");
    await page.keyboard.press("Control+z");
    await expect(editor.locator("strong")).toHaveCount(0);
    await page.keyboard.press("Control+Shift+z");
    await expect(editor.locator("strong")).toContainText("boldword");
    await page.keyboard.press("Control+Shift+z");
    await expect(editor).toContainText("tail");

    // Table insertion via FormatToolbar
    await page.keyboard.press("Enter");
    await page.locator('button[aria-label="Table"]').click();
    await page.locator('button[aria-label="2 by 2 table"]').click();
    await expect(editor.locator("table")).toBeVisible();
    await expect(editor.locator("table tr")).toHaveCount(2);
    await expect(editor.locator("table tr").first().locator("td, th")).toHaveCount(2);
  });

  test("opens TemplateGalleryModal and loads a starter template", async ({
    page,
    viteServer,
  }) => {
    const editor = await openReadyEditor(page, viteServer.url);
    await page.locator('button[aria-label="Import / Export"]').click();
    await page.getByRole("button", { name: /Template Gallery/i }).click();
    const dialog = page.locator('div[role="dialog"]').filter({ hasText: "Document Templates" });
    await expect(dialog).toBeVisible();

    await dialog.getByRole("button").filter({ hasText: /Meeting|Email|Essay|Report|Blog|Letter/i }).first().click();
    await expect(dialog).toBeHidden();
    const text = (await editor.innerText()).trim();
    expect(text.length).toBeGreaterThan(20);
  });

  test("creates, edits, runs, and deletes a custom AI action", async ({
    page,
    viteServer,
    backendMocks,
  }) => {
    const editor = await openReadyEditor(page, viteServer.url);
    await editor.click();
    await page.keyboard.type("Draft text for custom tool.");

    await page.locator('button[aria-label="Open settings"]').click();
    const settings = page.locator('div[role="dialog"][aria-labelledby="settings-title"]');
    await settings.getByRole("button", { name: "Custom Actions", exact: true }).click();
    await expect(settings).toContainText("Customize built-in AI instructions");

    // Create custom action
    await settings.getByRole("button", { name: /Add|New/i }).first().click();
    const form = page.locator('div[role="dialog"]').last();
    await form.getByPlaceholder("e.g. Minimal Polish").fill("Punchy Edit");
    await form
      .getByPlaceholder(/Fix awkward phrasing/i)
      .fill("Make the text punchy and direct.");
    await form.getByRole("button", { name: /Save|Create|Add/i }).last().click();
    await expect(settings).toContainText("Punchy Edit");

    // Edit custom action
    await settings.locator('button[title="Edit custom tool"]').first().click();
    const editForm = page.locator('div[role="dialog"]').last();
    await editForm
      .getByPlaceholder(/Fix awkward phrasing/i)
      .fill("Make the text punchy, crisp, and direct.");
    await editForm.getByRole("button", { name: /Save|Update/i }).last().click();

    // Run custom action from editor toolbar
    await settings.locator('button[aria-label="Close settings"]').click();
    await page
      .locator('nav[aria-label="Tool actions"] button')
      .filter({ hasText: /^Punchy Edit$/ })
      .click();
    await expect
      .poll(() =>
        backendMocks.requests.some(
          (r) =>
            r.path === "/transform" &&
            String(r.body?.prompt || "").includes("Make the text punchy, crisp, and direct."),
        ),
      )
      .toBe(true);

    // Delete custom action
    await page.locator('button[aria-label="Open settings"]').click();
    await settings.getByRole("button", { name: "Custom Actions", exact: true }).click();
    await settings.locator('button[title="Delete custom tool"]').first().click();
    await expect(settings).not.toContainText("Punchy Edit");
  });

  test("removes a word from Your Dictionary inside Settings", async ({
    page,
    viteServer,
    backendMocks,
  }) => {
    await openReadyEditor(page, viteServer.url);
    await page.locator('button[aria-label="Open settings"]').click();
    const settings = page.locator('div[role="dialog"][aria-labelledby="settings-title"]');
    await settings.getByRole("button", { name: "Your Dictionary", exact: true }).click();

    await settings.locator('input[aria-label="Add a word to the dictionary"]').fill("lexremoveword");
    await settings.locator('button[aria-label="Add word to dictionary"]').click();
    await expect(settings).toContainText("lexremoveword");
    // Wait for /dictionary/add to settle so the sync queue does not coalesce add+remove into a no-op.
    await expect
      .poll(() =>
        backendMocks.requests.some(
          (r) => r.path === "/dictionary/add" && r.body?.word === "lexremoveword",
        ),
      )
      .toBe(true);

    await settings.locator('button[aria-label="Remove lexremoveword from dictionary"]').click();
    await expect(settings).not.toContainText("lexremoveword");
    await expect
      .poll(() =>
        backendMocks.requests.some(
          (r) => r.path === "/dictionary/remove" && r.body?.word === "lexremoveword",
        ),
      )
      .toBe(true);
  });

  test("prevents navigation on click and auxclick for editor links while keeping hover popover", async ({
    page,
    viteServer,
  }) => {
    const editor = await openReadyEditor(page, viteServer.url);
    await editor.click();
    await page.keyboard.type("Visit https://example.com/docs today");
    const link = editor.locator('a[href="https://example.com/docs"]');
    await expect(link).toBeVisible();

    const startUrl = page.url();
    const prevented = await link.evaluate((el) => {
      const clickEvt = new MouseEvent("click", { bubbles: true, cancelable: true });
      el.dispatchEvent(clickEvt);
      const auxEvt = new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 });
      el.dispatchEvent(auxEvt);
      return { click: clickEvt.defaultPrevented, auxclick: auxEvt.defaultPrevented };
    });
    expect(prevented.click).toBe(true);
    expect(prevented.auxclick).toBe(true);
    expect(page.url()).toBe(startUrl);

    await link.hover();
    await expect(page.locator('input[aria-label="Link URL"]')).toHaveValue(
      "https://example.com/docs",
    );

    // Click a nested <strong> child inside a link and verify navigation is blocked while caret lands inside.
    await editor.evaluate((el) => {
      const p = el.querySelector("p");
      if (!p) return;
      const a = document.createElement("a");
      a.href = "https://example.com/nested";
      const strong = document.createElement("strong");
      strong.textContent = "NestedBold";
      a.appendChild(strong);
      p.appendChild(document.createTextNode(" "));
      p.appendChild(a);
    });
    const nestedStrong = editor.locator('a[href="https://example.com/nested"] strong');
    await expect(nestedStrong).toBeVisible();
    const nestedPrevented = await nestedStrong.evaluate((el) => {
      const clickEvt = new MouseEvent("click", { bubbles: true, cancelable: true });
      el.dispatchEvent(clickEvt);
      return clickEvt.defaultPrevented;
    });
    expect(nestedPrevented).toBe(true);
    await nestedStrong.click();
    expect(page.url()).toBe(startUrl);
    const caretInStrong = await page.evaluate(() => {
      const sel = window.getSelection();
      const node = sel?.anchorNode;
      return Boolean(node && (node.parentElement?.closest("a") || (node as Element).closest?.("a")));
    });
    expect(caretInStrong).toBe(true);
  });
});
