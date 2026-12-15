import { openEditorReady, toolButton } from "../../fixtures/editor";
import { expect, test } from "../../fixtures/frontend";

const TWO_ISSUES = "An errror and They is broken.";

test.describe("Review panel bulk actions", () => {
  test("Accept all applies every suggestion in one pass and clears the review", async ({
    page,
    viteServer,
  }) => {
    const editor = await openEditorReady(page, viteServer.url);
    await editor.click();
    await page.keyboard.type(TWO_ISSUES);
    await toolButton(page, "Proofread").click();

    await expect(page.locator('[data-lex-status="issues"]')).toBeVisible();
    await page.getByRole("button", { name: "Accept all 2 suggestions" }).click();

    await expect(editor).toContainText("An error and They are broken.");
    await expect(page.locator('[data-lex-status="all-clear"]')).toBeVisible();
    await expect(
      page.locator('button[aria-label="Accept replacement"]'),
    ).toHaveCount(0);
  });

  test("Dismiss all keeps the text, hides every mark, and stays dismissed after a re-check and a reload", async ({
    page,
    viteServer,
  }) => {
    const editor = await openEditorReady(page, viteServer.url);
    await editor.click();
    await page.keyboard.type(TWO_ISSUES);
    const proofread = toolButton(page, "Proofread");
    await proofread.click();

    await expect(page.locator('[data-lex-status="issues"]')).toBeVisible();
    await page.getByRole("button", { name: "Dismiss all suggestions" }).click();

    await expect(editor).toContainText(TWO_ISSUES);
    await expect(editor.locator(".lex-error")).toHaveCount(0);
    await expect(page.locator('[data-lex-status="all-clear"]')).toBeVisible();
    const stored = await page.evaluate(() =>
      localStorage.getItem("lexicon:dismissed_keys"),
    );
    expect(JSON.parse(stored ?? "[]")).toHaveLength(2);

    // Toggle Proofread off and on to force a fresh /grammar/check for the same text.
    await proofread.click();
    await proofread.click();
    await expect(page.locator('[data-lex-status="all-clear"]')).toBeVisible();
    await expect(editor.locator(".lex-error")).toHaveCount(0);

    await page.reload();
    await expect(page.locator(".ProseMirror")).toContainText(TWO_ISSUES);
    await toolButton(page, "Proofread").click();
    // The status badge is not shown on a fresh load. The review panel picks one of
    // three clear messages at random (BLOOM_MESSAGES in ReviewPanel.jsx).
    await expect(
      page.getByText(
        /No issues detected\. Your draft is clear\.|Every sentence reads cleanly\.|Nothing needs attention here\./,
      ),
    ).toBeVisible();
    await expect(page.locator(".ProseMirror .lex-error")).toHaveCount(0);
  });
});
