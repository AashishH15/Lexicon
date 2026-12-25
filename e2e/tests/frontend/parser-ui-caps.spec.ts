import { expect, test } from "../../fixtures/frontend";

test.describe("Frontend parser and UI caps", () => {
  test("caps KaTeX preview formula length and \\rule dimensions", async ({
    page,
    viteServer,
  }) => {
    await page.addInitScript(() => {
      localStorage.setItem("lexicon:aiSetupDone", "true");
    });
    await page.goto(viteServer.url);

    const editor = page.locator(".ProseMirror");
    await expect(editor).toBeVisible();
    await editor.click();

    await page.locator('button[aria-label="Math"]').click();
    await page.getByRole("button", { name: "Inline math" }).click();

    const mathInput = page.locator('input[aria-label="Math expression (LaTeX)"]');
    const saveButton = page.locator('button[aria-label="Save equation"]');
    await expect(mathInput).toBeVisible();

    await mathInput.fill("a".repeat(2001));
    await expect(page.getByRole("alert")).toContainText("2,000");
    await expect(saveButton).toBeDisabled();

    await mathInput.fill("\\rule{500em}{500em}");
    await expect(saveButton).toBeEnabled();
    const renderedRule = page.locator(".katex-html .katex-rule").first();
    await expect(renderedRule).toBeVisible();
    const style = (await renderedRule.getAttribute("style")) || "";
    expect(style).not.toContain("500em");
    expect(style).toContain("20em");
    const box = await renderedRule.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeLessThan(800);
    expect(box!.height).toBeLessThan(800);
  });
});
