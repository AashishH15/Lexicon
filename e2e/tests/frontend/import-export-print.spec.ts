import { expect, mockTauriIpc, test } from "../../fixtures/frontend";
import type { BrowserContext, Download } from "@playwright/test";
import { buildSampleDocxBuffer, readZipEntries } from "../../fixtures/zip";

const BLOCKED_HOST = "evil.example";

// Each rule targets a different box, so one rule cannot hide another request.
const REMOTE_CSS = [
  `@\\\\69mport "https://${BLOCKED_HOST}/double-escaped-import.css";`,
  `@/**/import "https://${BLOCKED_HOST}/split-import.css";`,
  `html { background: url/**/(https://${BLOCKED_HOST}/comment.png); }`,
  `body { background: \\\\75 rl(https://${BLOCKED_HOST}/double-escaped.png); }`,
  `p { content: "\n; background: image-set("https://${BLOCKED_HOST}/newline.png" 1x); }`,
  `p::before { content: "x"; background: image-set/**/("https://${BLOCKED_HOST}/image-set.png" 1x); }`,
  `h4 { background: src("https://${BLOCKED_HOST}/src-fn.png"); }`,
  `h5 { background: src\\28"https://${BLOCKED_HOST}/src-esc.png"\\29; }`,
  `h6 { background: \\73 rc("https://${BLOCKED_HOST}/src-hex.png"); }`,
  `p::after { content: "/* keep */"; color: navy; }`,
  `main, body > p { background: url(https://${BLOCKED_HOST}/unclosed.png`,
].join("\n");

const REMOTE_IMAGE_HTML = [
  '<p>Remote image check. <a href="https://example.com/docs">Docs</a></p>',
  `<img src="https://${BLOCKED_HOST}/pixel.png" alt="remote">`,
  '<img src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==" alt="local">',
].join("");

async function readDownload(download: Download): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of await download.createReadStream()) {
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

// Opens exported HTML in a real page and returns the blocked-host requests it makes.
async function remoteRequestsFrom(
  context: BrowserContext,
  html: string,
): Promise<string[]> {
  const preview = await context.newPage();
  const requested: string[] = [];
  await preview.route(
    (url) => url.hostname === BLOCKED_HOST,
    async (route) => {
      requested.push(route.request().url());
      await route.abort();
    },
  );
  await preview.setContent(html, { waitUntil: "load" });
  await preview.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  await preview.close();
  return requested;
}

test.describe("Frontend Import, Export & Print Pipelines", () => {
  test("imports a .docx file and exports valid .docx and .epub ZIP archives", async ({
    page,
    viteServer,
  }) => {
    await page.addInitScript(() => {
      localStorage.setItem("lexicon:aiSetupDone", "true");
    });
    await page.goto(viteServer.url);

    const editor = page.locator(".ProseMirror");
    await expect(editor).toBeVisible();

    const docxInput = buildSampleDocxBuffer(
      "Imported Doc Title",
      "Imported paragraph text for E2E verification.",
    );

    await page.locator('button[aria-label="Import / Export"]').click();
    const fileInput = page.locator('input[type="file"]');
    await fileInput.setInputFiles({
      name: "e2e-import.docx",
      mimeType:
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      buffer: docxInput,
    });
    await page.getByRole("button", { name: "Import File", exact: true }).click();

    await expect(editor).toContainText("Imported Doc Title");
    await expect(editor).toContainText(
      "Imported paragraph text for E2E verification.",
    );

    // Export as DOCX and validate ZIP structure
    await page.locator('button[aria-label="Import / Export"]').click();
    await page.getByRole("button", { name: "Export as DOCX…" }).click();
    const docxDownloadPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: "Generate .docx" }).click();
    const docxDownload = await docxDownloadPromise;
    expect(docxDownload.suggestedFilename()).toMatch(/\.docx$/i);
    const docxStream = await docxDownload.createReadStream();
    const docxChunks: Buffer[] = [];
    for await (const chunk of docxStream) {
      docxChunks.push(Buffer.from(chunk));
    }
    const docxFiles = readZipEntries(Buffer.concat(docxChunks));
    expect(docxFiles.has("[Content_Types].xml")).toBe(true);
    expect(docxFiles.has("word/document.xml")).toBe(true);
    const exportedDocXml = docxFiles.get("word/document.xml")!.toString("utf8");
    expect(exportedDocXml).toContain(
      "Imported paragraph text for E2E verification.",
    );

    // Export as EPUB and validate ZIP structure
    await page.locator('button[aria-label="Import / Export"]').click();
    await page.getByRole("button", { name: "Export as EPUB…" }).click();
    await page.getByLabel("Book Title").fill("E2E Novel");
    const epubDownloadPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: "Generate .epub" }).click();
    const epubDownload = await epubDownloadPromise;
    expect(epubDownload.suggestedFilename()).toMatch(/\.epub$/i);
    const epubStream = await epubDownload.createReadStream();
    const epubChunks: Buffer[] = [];
    for await (const chunk of epubStream) {
      epubChunks.push(Buffer.from(chunk));
    }
    const epubFiles = readZipEntries(Buffer.concat(epubChunks));
    expect(epubFiles.get("mimetype")?.toString("utf8")).toBe(
      "application/epub+zip",
    );
    expect(epubFiles.has("META-INF/container.xml")).toBe(true);
    const xhtmlContents = [...epubFiles.entries()]
      .filter(([name]) => name.endsWith(".xhtml") || name.endsWith(".html"))
      .map(([, buf]) => buf.toString("utf8"));
    expect(xhtmlContents.length).toBeGreaterThan(0);
    expect(
      xhtmlContents.some((content) =>
        content.includes("Imported paragraph text for E2E verification."),
      ),
    ).toBe(true);
  });

  test("strips @import and external CSS urls from styled HTML export", async ({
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
    await page.keyboard.type("Styled export CSS check.");

    await page.locator('button[aria-label="Import / Export"]').click();
    await page.getByRole("button", { name: "Export as Styled HTML…" }).click();
    await page
      .getByPlaceholder("/* e.g. .ProseMirror p { color: #333; } */")
      .fill(
        '@import url("https://evil.example/theme.css"); .ProseMirror p { color: navy; background: url(https://evil.example/pixel.png); } h1 { background-image: image-set("https://evil.example/x.png" 1x); } h2 { background-image: image-set(linear-gradient(rgb(0,0,0), rgb(1,1,1)) 1x, "https://evil.example/nested.png" 2x); } h3 { background-image: image("https://evil.example/image-fn.png"); }',
      );

    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download HTML" }).click();
    const download = await downloadPromise;
    const stream = await download.createReadStream();
    const chunks: Buffer[] = [];
    for await (const chunk of stream) {
      chunks.push(Buffer.from(chunk));
    }
    const html = Buffer.concat(chunks).toString("utf8");
    expect(html).toContain("Styled export CSS check.");
    expect(html).toContain(".ProseMirror p { color: navy;");
    expect(html).not.toMatch(/@import/i);
    expect(html).not.toContain("https://evil.example");
    expect(html).toMatch(
      /url\((?:\/node_modules\/katex\/dist\/fonts\/|\/assets\/|fonts\/)KaTeX_[^)]+\)/,
    );
  });

  test("styled HTML export makes no remote request from commented or escaped CSS", async ({
    page,
    context,
    viteServer,
  }) => {
    await page.addInitScript(() => {
      localStorage.setItem("lexicon:aiSetupDone", "true");
    });
    await page.goto(viteServer.url);

    const editor = page.locator(".ProseMirror");
    await expect(editor).toBeVisible();
    await editor.click();
    await page.keyboard.type("Styled export request check.");

    await page.locator('button[aria-label="Import / Export"]').click();
    await page.getByRole("button", { name: "Export as Styled HTML…" }).click();
    await page
      .getByPlaceholder("/* e.g. .ProseMirror p { color: #333; } */")
      .fill(REMOTE_CSS);
    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download HTML" }).click();
    const html = (await readDownload(await downloadPromise)).toString("utf8");

    expect(html).toContain("Styled export request check.");
    expect(html).toContain('p::after { content: "/* keep */"; color: navy; }');
    expect(await remoteRequestsFrom(context, html)).toEqual([]);
  });

  test("quick HTML and EPUB exports drop a remote image from an imported document", async ({
    page,
    context,
    viteServer,
  }) => {
    await page.route(
      (url) => url.hostname === BLOCKED_HOST,
      (route) => route.abort(),
    );
    await page.addInitScript(() => {
      localStorage.setItem("lexicon:aiSetupDone", "true");
    });
    await page.goto(viteServer.url);
    const editor = page.locator(".ProseMirror");
    await expect(editor).toBeVisible();

    await page.locator('button[aria-label="Import / Export"]').click();
    await page.locator('input[type="file"]').setInputFiles({
      name: "remote-image.html",
      mimeType: "text/html",
      buffer: Buffer.from(REMOTE_IMAGE_HTML),
    });
    await page.getByRole("button", { name: "Import File", exact: true }).click();
    await expect(editor).toContainText("Remote image check.");
    // The editor keeps the remote image, so only the export can remove it.
    await expect(editor.locator(`img[src*="${BLOCKED_HOST}"]`)).toHaveCount(1);

    await page.locator('button[aria-label="Import / Export"]').click();
    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: "Export as HTML", exact: true }).click();
    const html = (await readDownload(await downloadPromise)).toString("utf8");

    expect(html).toContain("Remote image check.");
    expect(html).toContain('href="https://example.com/docs"');
    expect(html).toContain("data:image/png;base64,");
    expect(await remoteRequestsFrom(context, html)).toEqual([]);

    await page.locator('button[aria-label="Import / Export"]').click();
    await page.getByRole("button", { name: "Export as EPUB…" }).click();
    await page.getByLabel("Book Title").fill("Remote Image Book");
    const epubDownloadPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: "Generate .epub" }).click();
    const epubFiles = readZipEntries(await readDownload(await epubDownloadPromise));
    const chapter = epubFiles.get("OEBPS/chapter1.xhtml")!.toString("utf8");
    const parsed = await page.evaluate((xhtml) => {
      const doc = new DOMParser().parseFromString(xhtml, "application/xhtml+xml");
      return {
        parseErrors: doc.getElementsByTagName("parsererror").length,
        images: Array.from(doc.querySelectorAll("img"), (img) => img.alt),
        links: Array.from(doc.querySelectorAll("a"), (a) => a.getAttribute("href")),
      };
    }, chapter);
    expect(parsed).toEqual({
      parseErrors: 0,
      images: ["local"],
      links: ["https://example.com/docs"],
    });
    expect(chapter).not.toContain(BLOCKED_HOST);
  });

  test("renders public/print.html via Tauri preview bridge and invokes ready/save/cancel commands", async ({
    page,
    viteServer,
  }) => {
    const tauri = await mockTauriIpc(page);
    await page.goto(`${viteServer.url}/print.html`);
    await page.evaluate(() =>
      (
        window as unknown as {
          __LEXICON_SET_PRINT_HTML__: (html: string) => Promise<void>;
        }
      ).__LEXICON_SET_PRINT_HTML__(
        "<h1>Sample Print Title</h1><p>Printed body from Lexicon.</p>",
      ),
    );

    const toolbar = page.locator('[role="toolbar"][aria-label="PDF preview actions"]');
    await expect(toolbar).toBeVisible();
    await expect(page.locator("h1")).toContainText("Sample Print Title");
    await expect(page.locator("body")).toContainText(
      "Printed body from Lexicon.",
    );

    await expect
      .poll(() => tauri.invokes.map((i) => i.cmd))
      .toContain("native_pdf_preview_ready");

    // The mocked save command returns no "started" value, so the toolbar re-enables.
    await toolbar.getByRole("button", { name: "Save PDF" }).click();
    await expect
      .poll(() => tauri.invokes.map((i) => i.cmd))
      .toContain("native_pdf_save");

    const cancel = toolbar.getByRole("button", { name: "Cancel" });
    await expect(cancel).toBeEnabled();
    await cancel.click();
    await expect
      .poll(() => tauri.invokes.map((i) => i.cmd))
      .toContain("native_pdf_cancel");
  });

  test.describe("Windows native PDF export", () => {
    // The app picks the native renderer only for a Tauri window on Windows.
    test.use({
      userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    });

    test("sends clean document HTML without proofreading marks to native_pdf_export", async ({
      page,
      viteServer,
    }) => {
      const tauri = await mockTauriIpc(page);
      await page.addInitScript(() => {
        localStorage.setItem("lexicon:aiSetupDone", "true");
      });
      await page.goto(viteServer.url);

      const editor = page.locator(".ProseMirror");
      await expect(editor).toBeVisible();
      await editor.click();
      await page.keyboard.type("Print this errror exactly once.");
      await page
        .locator('nav[aria-label="Tool actions"] button')
        .filter({ hasText: /^Proofread/ })
        .click();
      // A visible mark proves the live editor has decorations to strip.
      await expect(editor.locator(".lex-error").first()).toBeVisible();

      await page.locator('button[aria-label="Import / Export"]').click();
      await page.getByRole("button", { name: "Export as PDF…" }).click();
      await page.getByRole("button", { name: "Print / Save as PDF" }).click();

      await expect
        .poll(() => tauri.invokes.map((i) => i.cmd))
        .toContain("native_pdf_export");
      const call = tauri.invokes.find((i) => i.cmd === "native_pdf_export");
      const html = String((call?.args as { html?: string })?.html ?? "");
      expect(html).toContain("Print this errror exactly once.");
      expect(html).not.toContain("lex-error");
    });

    test("PDF custom CSS makes no remote request from commented or escaped CSS", async ({
      page,
      context,
      viteServer,
    }) => {
      const tauri = await mockTauriIpc(page);
      await page.addInitScript(() => {
        localStorage.setItem("lexicon:aiSetupDone", "true");
      });
      await page.goto(viteServer.url);

      const editor = page.locator(".ProseMirror");
      await expect(editor).toBeVisible();
      await editor.click();
      await page.keyboard.type("PDF request check.");

      await page.locator('button[aria-label="Import / Export"]').click();
      await page.getByRole("button", { name: "Export as PDF…" }).click();
      await page
        .getByPlaceholder("/* e.g. .ProseMirror p { color: #333; } */")
        .fill(REMOTE_CSS);
      await page.getByRole("button", { name: "Print / Save as PDF" }).click();

      await expect
        .poll(() => tauri.invokes.map((i) => i.cmd))
        .toContain("native_pdf_export");
      const call = tauri.invokes.find((i) => i.cmd === "native_pdf_export");
      const html = String((call?.args as { html?: string })?.html ?? "");
      expect(html).toContain("PDF request check.");
      expect(await remoteRequestsFrom(context, html)).toEqual([]);
    });
  });

  test("exports DOCX tracked changes aligned around code blocks without altering code", async ({
    page,
    viteServer,
  }) => {
    await page.route(
      (url) =>
        url.hostname === "127.0.0.1" &&
        (url.port === "8000" || url.port === "18000") &&
        url.pathname === "/grammar/check",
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
        const body = req.postDataJSON() as { text?: string };
        const text = String(body?.text || "");
        const matches = [];
        let cursor = 0;
        while ((cursor = text.indexOf("teh", cursor)) >= 0) {
          matches.push({
            offset: cursor,
            length: 3,
            message: "Possible spelling mistake found.",
            replacements: ["the"],
            category: "TYPOS",
          });
          cursor += 3;
        }
        await route.fulfill({
          status: 200,
          headers: corsHeaders,
          contentType: "application/json",
          body: JSON.stringify({ matches }),
        });
      },
    );

    await page.addInitScript(() => {
      localStorage.setItem("lexicon:aiSetupDone", "true");
    });
    await page.goto(viteServer.url);
    const editor = page.locator(".ProseMirror");
    await expect(editor).toBeVisible();

    await page.locator('button[aria-label="Import / Export"]').click();
    await page.locator('input[type="file"]').setInputFiles({
      name: "code-block-track.html",
      mimeType: "text/html",
      buffer: Buffer.from(
        "<p>teh first</p><pre><code>code line</code></pre><p>teh second</p>",
      ),
    });
    await page.getByRole("button", { name: "Import File", exact: true }).click();
    await expect(editor).toContainText("code line");

    await page
      .locator('nav[aria-label="Tool actions"] button')
      .filter({ hasText: /^Proofread/ })
      .click();
    await expect(editor.locator(".lex-error")).toHaveCount(2);

    await page.locator('button[aria-label="Import / Export"]').click();
    await page.getByRole("button", { name: "Export as DOCX…" }).click();
    await expect(
      page.getByLabel("Export with Tracked Suggestions"),
    ).toBeChecked();
    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: "Generate .docx" }).click();
    const files = readZipEntries(await readDownload(await downloadPromise));
    const xml = files.get("word/document.xml")!.toString("utf8");

    expect((xml.match(/<w:delText xml:space="preserve">teh<\/w:delText>/g) || []).length).toBe(2);
    expect(xml).toContain('<w:t xml:space="preserve"> first</w:t>');
    expect(xml).toContain('<w:t xml:space="preserve"> second</w:t>');
    expect(xml).toContain('<w:t xml:space="preserve">code line</w:t>');
    expect(xml).not.toContain('<w:delText xml:space="preserve">code');
  });
});
