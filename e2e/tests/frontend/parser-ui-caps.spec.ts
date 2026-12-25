import { expect, test } from "../../fixtures/frontend";
import { buildSampleDocxBuffer, buildStoredZip, readZipEntries } from "../../fixtures/zip";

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

  test("numbers ordered list Markdown exports and rejects deeply nested HTML", async ({
    page,
    viteServer,
  }) => {
    await page.addInitScript(() => {
      localStorage.setItem("lexicon:aiSetupDone", "true");
    });
    await page.goto(viteServer.url);

    const editor = page.locator(".ProseMirror");
    await expect(editor).toBeVisible();

    // Ordered list export emits sequential numbers via the custom linear listItem rule.
    await editor.click();
    await page.keyboard.type("1. First item");
    await page.keyboard.press("Enter");
    await page.keyboard.type("Second item");
    await page.locator('button[aria-label="Import / Export"]').click();
    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: "Export as Markdown" }).click();
    const download = await downloadPromise;
    const stream = await download.createReadStream();
    const chunks: Buffer[] = [];
    for await (const chunk of stream) {
      chunks.push(Buffer.from(chunk));
    }
    const markdown = Buffer.concat(chunks).toString("utf8");
    expect(markdown).toContain("1.  First item");
    expect(markdown).toContain("2.  Second item");

    // Deeply nested HTML (imported via .html) is rejected cleanly during Markdown export.
    const deepHtml = `${"<blockquote>".repeat(70)}<p>Deep</p>${"</blockquote>".repeat(70)}`;
    await page.locator('button[aria-label="Import / Export"]').click();
    await page.locator('input[type="file"]').setInputFiles({
      name: "deep.html",
      mimeType: "text/html",
      buffer: Buffer.from(deepHtml, "utf8"),
    });
    await page.getByRole("button", { name: "Import File", exact: true }).click();
    await expect(editor).toContainText("Deep");

    await page.locator('button[aria-label="Import / Export"]').click();
    await page.getByRole("button", { name: "Export as Markdown" }).click();
    await expect(page.getByText("Export Failed")).toBeVisible();
    await expect(page.getByText(/nested too deeply/i)).toBeVisible();
  });

  test("rejects a .docx archive with excessive XML nesting depth", async ({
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
    await page.keyboard.type("Keep existing draft.");

    const valid = readZipEntries(buildSampleDocxBuffer("Deep", "body"));
    const depth = 270;
    const nested = `${"<w:r>".repeat(depth)}<w:t>deep</w:t>${"</w:r>".repeat(depth)}`;
    const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body><w:p>${nested}</w:p></w:body>
</w:document>`;
    const entries = [...valid.entries()].map(([name, content]) => ({
      name,
      content: name === "word/document.xml" ? documentXml : content,
    }));

    await page.locator('button[aria-label="Import / Export"]').click();
    await page.locator('input[type="file"]').setInputFiles({
      name: "deep.docx",
      mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      buffer: buildStoredZip(entries),
    });
    await page.getByRole("button", { name: "Import File", exact: true }).click();

    await expect(page.getByText("Import Failed")).toBeVisible();
    await expect(page.getByText(/depth|nesting/i)).toBeVisible();
    await page.getByRole("button", { name: "OK", exact: true }).click();
    await expect(editor).toContainText("Keep existing draft.");
  });
});
