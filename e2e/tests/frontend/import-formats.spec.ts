import type { Locator } from "@playwright/test";
import { importFile, openEditorReady } from "../../fixtures/editor";
import { expect, test } from "../../fixtures/frontend";
import {
  buildSampleDocxBuffer,
  buildStoredZip,
  readZipEntries,
  type ZipEntryInput,
} from "../../fixtures/zip";

const DOCX_MIME =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

async function editorHtml(editor: Locator): Promise<string> {
  return editor.evaluate((el) => el.innerHTML);
}

test.describe("Import by file type", () => {
  test("imports .txt as paragraphs with line breaks and escapes markup", async ({
    page,
    viteServer,
  }) => {
    const editor = await openEditorReady(page, viteServer.url);
    await importFile(page, {
      name: "notes.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("First line\nsecond line\n\nSecond <b>paragraph</b> & more", "utf8"),
    });

    await expect(editor.locator("p")).toHaveCount(2);
    await expect(editor.locator("p").first().locator("br")).toHaveCount(1);
    // Angle brackets in a text file are literal text, never markup.
    await expect(editor.locator("b")).toHaveCount(0);
    await expect(editor).toContainText("Second <b>paragraph</b> & more");
  });

  for (const extension of ["md", "markdown"]) {
    test(`imports .${extension} as headings, emphasis and lists`, async ({
      page,
      viteServer,
    }) => {
      const editor = await openEditorReady(page, viteServer.url);
      await importFile(page, {
        name: `readme.${extension}`,
        mimeType: "text/markdown",
        buffer: Buffer.from("# Big Title\n\nSome **bold** text.\n\n- one\n- two\n", "utf8"),
      });

      await expect(editor.locator("h1")).toHaveText("Big Title");
      await expect(editor.locator("strong")).toHaveText("bold");
      await expect(editor.locator("li")).toHaveCount(2);
    });
  }

  for (const extension of ["html", "htm"]) {
    test(`imports .${extension} as formatted content`, async ({ page, viteServer }) => {
      const editor = await openEditorReady(page, viteServer.url);
      await importFile(page, {
        name: `page.${extension}`,
        mimeType: "text/html",
        buffer: Buffer.from("<h2>Html Title</h2><p>Body <em>text</em>.</p>", "utf8"),
      });

      await expect(editor.locator("h2")).toHaveText("Html Title");
      await expect(editor.locator("em")).toHaveText("text");
    });
  }

  test("drops scripts and event handlers from imported HTML", async ({
    page,
    viteServer,
  }) => {
    const editor = await openEditorReady(page, viteServer.url);
    const hostile = [
      "<p>Safe visible text</p>",
      "<script>window.__lexiconPwned = 'script';</script>",
      '<img src="x" onerror="window.__lexiconPwned = \'onerror\'">',
      '<p onclick="window.__lexiconPwned = \'onclick\'">Click target</p>',
      '<a href="javascript:window.__lexiconPwned=\'href\'">bad link</a>',
      '<iframe src="about:blank"></iframe>',
    ].join("");
    await importFile(page, {
      name: "hostile.html",
      mimeType: "text/html",
      buffer: Buffer.from(hostile, "utf8"),
    });

    await expect(editor).toContainText("Safe visible text");
    await expect(editor).toContainText("Click target");
    const html = await editorHtml(editor);
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/\bon\w+\s*=/i);
    expect(html).not.toMatch(/javascript:/i);
    expect(html).not.toMatch(/<iframe/i);

    await editor.getByText("Click target").click();
    await page.waitForTimeout(250);
    expect(await page.evaluate(() => (window as any).__lexiconPwned)).toBeUndefined();
  });
});

test.describe("DOCX import hardening", () => {
  test("ignores archive entries that try to escape the extraction root", async ({
    page,
    viteServer,
  }) => {
    const editor = await openEditorReady(page, viteServer.url);
    // Reuse the valid sample parts, then add path-traversal entry names next to them.
    const valid = readZipEntries(buildSampleDocxBuffer("Slip Title", "Slip body text."));
    const entries: ZipEntryInput[] = [...valid.entries()].map(([name, content]) => ({ name, content }));
    entries.push(
      { name: "../../evil.txt", content: "traversal" },
      { name: "..\\..\\evil.txt", content: "traversal" },
      { name: "/etc/evil.txt", content: "traversal" },
    );
    await importFile(page, {
      name: "zip-slip.docx",
      mimeType: DOCX_MIME,
      buffer: buildStoredZip(entries),
    });

    await expect(editor).toContainText("Slip Title");
    await expect(editor).toContainText("Slip body text.");
    await expect(page.getByText("Import Failed")).toHaveCount(0);
    await expect(editor).not.toContainText("traversal");
  });

  test("does not resolve external entities declared in the document XML", async ({
    page,
    viteServer,
  }) => {
    const editor = await openEditorReady(page, viteServer.url);
    const valid = readZipEntries(buildSampleDocxBuffer("Xxe Title", "placeholder"));
    const documentXml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE w:document [<!ENTITY leak SYSTEM "file:///c:/windows/win.ini">]>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:r><w:t>Before &leak; after</w:t></w:r></w:p>
  </w:body>
</w:document>`;
    const entries = [...valid.entries()].map(([name, content]) => ({
      name,
      content: name === "word/document.xml" ? documentXml : content,
    }));
    await importFile(page, {
      name: "xxe.docx",
      mimeType: DOCX_MIME,
      buffer: buildStoredZip(entries),
    });

    // Wait for a definite outcome first, so the negative checks cannot pass before the
    // import ran. Either result is safe: a rejected import, or one without the file content.
    await expect(
      page.getByText("Import Failed").or(editor.getByText("Before")),
    ).toBeVisible();
    await expect(editor).not.toContainText("for 16-bit app support");
    await expect(editor).not.toContainText("[fonts]");
    await expect(page.getByText("for 16-bit app support")).toHaveCount(0);
  });

  test("shows an Import Failed dialog for a .docx that is not a ZIP archive", async ({
    page,
    viteServer,
  }) => {
    const editor = await openEditorReady(page, viteServer.url);
    await editor.click();
    await page.keyboard.type("Keep this text");
    await importFile(page, {
      name: "fake.docx",
      mimeType: DOCX_MIME,
      buffer: Buffer.from("this is not a zip archive", "utf8"),
    });

    await expect(page.getByText("Import Failed")).toBeVisible();
    // JSZip words this error "is this a zip file ?", which the friendly-message regex
    // in ImportExportMenu.jsx does not match. The raw message shows today.
    await expect(page.getByText(/Could not import "fake\.docx"/)).toBeVisible();
    await page.getByRole("button", { name: "OK", exact: true }).click();
    await expect(editor).toContainText("Keep this text");
  });
});
