import type { Page } from "@playwright/test";
import { expect, test } from "../../fixtures/frontend";

async function openEditorReady(page: Page, url: string) {
  await page.addInitScript(() => {
    localStorage.setItem("lexicon:aiSetupDone", "true");
  });
  await page.goto(url);
  const editor = page.locator(".ProseMirror");
  await expect(editor).toBeVisible();
  // Wait for /ai/status to resolve so AI toolbar actions are unlocked.
  const rewriteBtn = page
    .locator('nav[aria-label="Tool actions"] button')
    .filter({ hasText: /^Rewrite$/ });
  await expect(rewriteBtn).toBeEnabled();
  return editor;
}

test.describe("Frontend Editor & Writing Flows", () => {
  test("types, applies formatting toolbar, and runs slash command", async ({
    page,
    viteServer,
  }) => {
    const editor = await openEditorReady(page, viteServer.url);

    await editor.click();
    await page.keyboard.type("Bold phrase");
    await page.keyboard.press("Control+a");
    await page.locator('button[aria-label="Bold"]').click();
    await expect(editor.locator("strong")).toContainText("Bold phrase");

    await editor.click();
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    await page.keyboard.type("/h1");

    const slashMenu = page.locator('[role="listbox"][aria-label="Slash commands"]');
    await expect(slashMenu).toBeVisible();
    await page.keyboard.press("Enter");
    await page.keyboard.type("Inserted Heading");
    await expect(editor.locator("h1")).toContainText("Inserted Heading");
  });

  test("proofreads editor text and accepts or dismisses suggestion cards", async ({
    page,
    viteServer,
  }) => {
    const editor = await openEditorReady(page, viteServer.url);

    await editor.click();
    await page.keyboard.type("An errror and They is broken.");

    await page
      .locator('nav[aria-label="Tool actions"] button')
      .filter({ hasText: /^Proofread/ })
      .click();

    const acceptButtons = page.locator('button[aria-label="Accept replacement"]');
    await expect(acceptButtons).toHaveCount(2);

    await acceptButtons.first().click();
    await expect(editor).toContainText("An error and");

    await page
      .locator('button[aria-label="Dismiss suggestion"]')
      .first()
      .click();
    await expect(acceptButtons).toHaveCount(0);
  });

  test("adds flagged words to the dictionary from the labeled card button", async ({
    page,
    viteServer,
    backendMocks,
  }) => {
    const grammarIgnoreLists: string[][] = [];
    // The shared mock ignores payload.ignore; filter here so the re-check
    // after adding a word verifies the real client contract.
    await page.route("**/grammar/check", async (route) => {
      const req = route.request();
      const origin = req.headers()["origin"] || "*";
      const corsHeaders = {
        "access-control-allow-origin": origin,
        "access-control-allow-methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
        "access-control-allow-headers": "Authorization, Content-Type",
        vary: "Origin",
      };

      if (req.method() === "OPTIONS") {
        await route.fulfill({ status: 204, headers: corsHeaders });
        return;
      }

      const payload = req.postDataJSON() as {
        text?: string;
        ignore?: string[];
      };
      const text = String(payload?.text || "");
      const ignore = Array.isArray(payload?.ignore)
        ? payload.ignore.map((w) => String(w).toLowerCase())
        : [];
      grammarIgnoreLists.push(ignore);
      const matches: Array<Record<string, unknown>> = [];
      const errIdx = text.indexOf("errror");
      if (errIdx >= 0 && !ignore.includes("errror")) {
        matches.push({
          offset: errIdx,
          length: 6,
          message: "Possible spelling mistake found.",
          replacements: ["error"],
          category: "TYPOS",
        });
      }
      const isIdx = text.indexOf("They is");
      if (isIdx >= 0) {
        matches.push({
          offset: isIdx,
          length: 7,
          message: "Verb agreement error.",
          replacements: ["They are"],
          category: "GRAMMAR",
        });
      }
      await route.fulfill({
        status: 200,
        headers: corsHeaders,
        contentType: "application/json",
        body: JSON.stringify({ matches }),
      });
    });

    const editor = await openEditorReady(page, viteServer.url);

    await editor.click();
    await page.keyboard.type("An errror and They is broken.");

    await page
      .locator('nav[aria-label="Tool actions"] button')
      .filter({ hasText: /^Proofread/ })
      .click();

    const dictButtons = page.getByRole("button", { name: "Add to Dictionary" });
    await expect(dictButtons).toHaveCount(2);

    for (let i = 0; i < 2; i += 1) {
      const btn = dictButtons.nth(i);
      await expect(btn).toBeVisible();
      await expect(btn).toHaveText("Add to Dictionary");
      await expect(btn).not.toHaveAttribute("aria-label", /.+/);
      await expect(btn).not.toHaveAttribute("title", /.+/);

      const card = btn.locator("xpath=ancestor::li[1]");
      const acceptBtn = card.getByRole("button", { name: "Accept replacement" });
      const [btnBox, cardBox, acceptBox] = await Promise.all([
        btn.boundingBox(),
        card.boundingBox(),
        acceptBtn.boundingBox(),
      ]);
      expect(btnBox).not.toBeNull();
      expect(cardBox).not.toBeNull();
      expect(acceptBox).not.toBeNull();
      expect(btnBox!.x).toBeGreaterThanOrEqual(cardBox!.x - 0.5);
      expect(btnBox!.x + btnBox!.width).toBeLessThanOrEqual(
        cardBox!.x + cardBox!.width + 0.5,
      );
      expect(btnBox!.y).toBeGreaterThanOrEqual(
        acceptBox!.y + acceptBox!.height - 0.5,
      );
      expect(btnBox!.y + btnBox!.height).toBeLessThanOrEqual(
        cardBox!.y + cardBox!.height + 0.5,
      );
    }

    await dictButtons.first().click();

    await expect
      .poll(() =>
        backendMocks.requests.some(
          (req) =>
            req.method === "POST" &&
            req.path === "/dictionary/add" &&
            req.body?.word === "errror",
        ),
      )
      .toBe(true);
    await expect
      .poll(() => grammarIgnoreLists.some((list) => list.includes("errror")))
      .toBe(true);
    await expect(dictButtons).toHaveCount(1);
    await expect(page.locator("li").filter({ hasText: "They is" })).toHaveCount(1);
    await expect(page.locator("li").filter({ hasText: "errror" })).toHaveCount(0);
  });

  test("reviews Rewrite DiffPopover, runs Express in English, and accepts/dismisses Continue ghost", async ({
    page,
    viteServer,
  }) => {
    const editor = await openEditorReady(page, viteServer.url);

    await editor.click();
    await page.keyboard.type("Draft sentence.");

    // Rewrite -> Review -> DiffPopover -> Apply
    await page
      .locator('nav[aria-label="Tool actions"] button')
      .filter({ hasText: /^Rewrite$/ })
      .click();

    const reviewBtn = page.locator('button[aria-label="Review suggestion"]');
    await expect(reviewBtn).toBeVisible();
    await reviewBtn.click();

    const diffDialog = page.locator(
      'div[role="dialog"][aria-label="Rewrite suggestion"]',
    );
    await expect(diffDialog).toBeVisible();
    await diffDialog.getByRole("button", { name: "Apply", exact: true }).click();
    await expect(editor).toContainText("Improved: Draft sentence.");

    // Express in English with active selection -> Professional tone -> Replace Selection
    await page.keyboard.press("Control+a");
    await page
      .locator('nav[aria-label="Tool actions"] button')
      .filter({ hasText: /^Express in English$/ })
      .click();

    const expressCard = page.locator('section[aria-label="Express in English"]');
    await expect(expressCard).toBeVisible();
    await expressCard
      .locator('button[role="tab"][aria-label="Professional tone"]')
      .click();

    const expressBody = expressCard.getByTestId("express-body");
    await expect(expressBody).toContainText("Professional English phrasing.");
    await expressCard
      .locator('button[aria-label="Replace selection"]')
      .click();
    await expect(editor).toContainText("Professional English phrasing.");

    // Continue ghost suggestion via /continue slash command (keeps focus in editor) -> Tab accepts
    await editor.click();
    await page.keyboard.press("End");
    await page.keyboard.type("/continue");
    await expect(
      page.locator('[role="listbox"][aria-label="Slash commands"]'),
    ).toBeVisible();
    await page.keyboard.press("Enter");

    const ghost = editor.locator(".lex-continue-ghost");
    await expect(ghost).toContainText("and clear structure.");
    await page.keyboard.press("Tab");
    await expect(ghost).toHaveCount(0);
    await expect(editor).toContainText(
      /Professional English phrasing\.\s*and clear structure\./,
    );

    // Continue again via /continue -> Escape dismisses without inserting
    await page.keyboard.type("/continue");
    await expect(
      page.locator('[role="listbox"][aria-label="Slash commands"]'),
    ).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(ghost).toContainText("Further ideas follow.");
    await page.keyboard.press("Escape");
    await expect(ghost).toHaveCount(0);
    await expect(editor).not.toContainText("Further ideas follow.");
  });

  test("preserves Proofread results on mark-only formatting and recovers in one click after edits", async ({
    page,
    viteServer,
    backendMocks,
  }) => {
    const editor = await openEditorReady(page, viteServer.url);
    const proofreadBtn = page
      .locator('nav[aria-label="Tool actions"] button')
      .filter({ hasText: /^Proofread/ });
    const acceptButtons = page.locator('button[aria-label="Accept replacement"]');
    const grammarCalls = () =>
      backendMocks.requests.filter((r) => r.path === "/grammar/check").length;

    await editor.click();
    await page.keyboard.type("An errror here.");
    await page.keyboard.press("Enter");
    await page.keyboard.type("They is broken.");

    await proofreadBtn.click();
    await expect(proofreadBtn).toHaveAttribute("aria-pressed", "true");
    await expect(acceptButtons).toHaveCount(2);
    await expect(editor.locator(".lex-error")).toHaveCount(2);
    const callsBeforeFormat = grammarCalls();

    // Mark-only formatting across multi-paragraph text keeps results and skips re-checks.
    await editor.click();
    await page.keyboard.press("Control+a");
    await page.keyboard.press("Control+b");
    await page.keyboard.press("Control+i");
    await expect(editor.locator("strong").filter({ hasText: "errror" })).toHaveCount(1);
    await expect(editor.locator("em").filter({ hasText: "broken" })).toHaveCount(1);
    await expect(acceptButtons).toHaveCount(2);
    await expect(editor.locator(".lex-error")).toHaveCount(2);
    await expect(proofreadBtn).toHaveAttribute("aria-pressed", "true");
    await page.waitForTimeout(450);
    expect(grammarCalls()).toBe(callsBeforeFormat);

    // Accepting a suggestion keeps Proofread active and syncs snapshot for immediate formatting.
    await acceptButtons.first().click();
    await expect(editor).toContainText("An error here.");
    await expect(proofreadBtn).toHaveAttribute("aria-pressed", "true");
    await expect(acceptButtons).toHaveCount(1);
    const callsAfterAccept = grammarCalls();
    await editor.click();
    await page.keyboard.press("Control+a");
    await page.keyboard.press("Control+b");
    await expect(acceptButtons).toHaveCount(1);
    await expect(proofreadBtn).toHaveAttribute("aria-pressed", "true");
    await page.waitForTimeout(450);
    expect(grammarCalls()).toBe(callsAfterAccept);

    // Blockquote wrap inserts a trailing empty paragraph in TipTap (adding "\n" to plain text),
    // so Proofread resets cleanly and recovers in one click with offsets aligned inside the quote.
    const blockquoteBtn = page
      .getByRole("toolbar", { name: "Formatting toolbar" })
      .getByRole("button", { name: "Blockquote" });
    await blockquoteBtn.click();
    await expect(editor.locator("blockquote")).toContainText("They is broken.");
    await expect(acceptButtons).toHaveCount(0);
    await expect(editor.locator(".lex-error")).toHaveCount(0);
    await expect(proofreadBtn).toHaveAttribute("aria-pressed", "false");

    await proofreadBtn.click();
    await expect(proofreadBtn).toHaveAttribute("aria-pressed", "true");
    await expect(acceptButtons).toHaveCount(1);
    await expect(editor.locator(".lex-error")).toHaveCount(1);

    // Accepting while wrapped in blockquote still edits the exact flagged word.
    await acceptButtons.first().click();
    await expect(editor.locator("blockquote")).toContainText("They are broken.");
    await expect(acceptButtons).toHaveCount(0);

    // A real text edit with auto-recheck off clears results and resets activeTool so 1 click re-runs.
    await editor.click();
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    await page.keyboard.type("They is wrong.");
    await proofreadBtn.click();
    await expect(acceptButtons).toHaveCount(1);
    await editor.click();
    await page.keyboard.press("End");
    await page.keyboard.type(" Extra");
    await expect(acceptButtons).toHaveCount(0);
    await expect(editor.locator(".lex-error")).toHaveCount(0);
    await expect(proofreadBtn).toHaveAttribute("aria-pressed", "false");

    await proofreadBtn.click();
    await expect(proofreadBtn).toHaveAttribute("aria-pressed", "true");
    await expect(acceptButtons).toHaveCount(1);
    await expect(editor.locator(".lex-error")).toHaveCount(1);
  });

  test("does not re-check on mark-only formatting when auto-recheck is enabled", async ({
    page,
    viteServer,
    backendMocks,
  }) => {
    await page.addInitScript(() => {
      localStorage.setItem("lexicon:proofreadAutoRecheck", "true");
    });
    const editor = await openEditorReady(page, viteServer.url);
    const proofreadBtn = page
      .locator('nav[aria-label="Tool actions"] button')
      .filter({ hasText: /^Proofread/ });
    const acceptButtons = page.locator('button[aria-label="Accept replacement"]');
    const grammarCalls = () =>
      backendMocks.requests.filter((r) => r.path === "/grammar/check").length;

    await editor.click();
    await page.keyboard.type("An errror and They is broken.");
    await proofreadBtn.click();
    await expect(acceptButtons).toHaveCount(2);
    const callsBeforeFormat = grammarCalls();

    await editor.click();
    await page.keyboard.press("Control+a");
    await page.keyboard.press("Control+b");
    await page.waitForTimeout(450);

    await expect(editor.locator("strong")).toContainText("errror");
    await expect(acceptButtons).toHaveCount(2);
    await expect(editor.locator(".lex-error")).toHaveCount(2);
    expect(grammarCalls()).toBe(callsBeforeFormat);
  });
});
