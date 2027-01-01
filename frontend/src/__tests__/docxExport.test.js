// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import JSZip from "jszip";
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { buildDocx, buildPlainText } from "../docxExport.js";
import { buildTextWithMap } from "../grammarHighlight.js";

const PNG_1PX =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

// 1x1 white JPEG (ffd8ff magic)
const JPEG_1PX =
  "/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==";

const SAMPLE_HTML = `
<h1>Chapter</h1>
<p>Hello <strong>bold</strong> and <em>italic</em>.</p>
<ul><li>One</li><li>Two</li></ul>
<ol><li>First</li></ol>
<blockquote><p>A quote.</p></blockquote>
<pre><code>const x = 1;</code></pre>
<table><tbody><tr><th>Head</th></tr><tr><td>Cell</td></tr></tbody></table>
`;

async function loadDocx(blob) {
  const zip = await JSZip.loadAsync(blob);
  const files = {};
  for (const name of Object.keys(zip.files)) {
    if (zip.files[name].dir) continue;
    files[name] = await zip.file(name).async("string");
  }
  return { zip, files };
}

function assertWellFormedXml(xml) {
  const doc = new DOMParser().parseFromString(xml, "text/xml");
  expect(doc.getElementsByTagName("parsererror").length).toBe(0);
}

describe("buildPlainText", () => {
  it("reproduces grammar-check plain text with block newlines and skips code blocks", () => {
    expect(buildPlainText(SAMPLE_HTML)).toBe(
      "Chapter\nHello bold and italic.\nOne\nTwo\nFirst\nA quote.\nHead\nCell"
    );
  });

  it("matches buildTextWithMap newline boundaries for code blocks in every position", () => {
    expect(buildPlainText("<pre><code>only code</code></pre>")).toBe("");
    expect(buildPlainText("<pre><code>code</code></pre><p>After.</p>")).toBe(
      "After."
    );
    expect(
      buildPlainText("<p>Before</p><pre><code>code</code></pre><p>After</p>")
    ).toBe("Before\nAfter");
    expect(
      buildPlainText(
        "<p>Before</p><pre><code>a</code></pre><pre><code>b</code></pre><p>After</p>"
      )
    ).toBe("Before\nAfter");
    expect(buildPlainText("<p>Before</p><pre><code>code</code></pre>")).toBe(
      "Before"
    );
  });

  it("skips math and images but keeps <br> and block newlines", () => {
    const html =
      '<p>Line one<br>Line two <span data-type="inline-math" data-latex="E = mc^2">x</span>.</p>' +
      '<div data-type="block-math" data-latex="a+b"></div>' +
      '<p><img src="data:image/png;base64,AA"></p>' +
      "<p>After.</p>";
    expect(buildPlainText(html)).toBe("Line one\nLine two .\nAfter.");
  });

  it.each([
    "<p>One<br>two</p><p>Three</p>",
    "<p>One<br><br>two</p>",
    "<p><br>One</p>",
    "<p>One<br></p><p>Two</p>",
    "<p><strong>One<br>two</strong> three</p>",
    "<ul><li><p>One<br>two</p></li><li><p>Three</p></li></ul>",
  ])("matches buildTextWithMap for line breaks in %s", (html) => {
    const editor = new Editor({ extensions: [StarterKit], content: html });
    expect(buildPlainText(editor.getHTML())).toBe(
      buildTextWithMap(editor.state.doc).text
    );
    editor.destroy();
  });
});

describe("buildDocx — structure", () => {
  it("returns a Blob with the DOCX mime type and all required parts", async () => {
    const blob = await buildDocx({ html: "<p>Hi</p>" });
    expect(blob).toBeInstanceOf(Blob);
    expect(blob.type).toBe(
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    );
    const { files } = await loadDocx(blob);
    expect(files["[Content_Types].xml"]).toBeTruthy();
    expect(files["_rels/.rels"]).toBeTruthy();
    expect(files["word/document.xml"]).toBeTruthy();
    expect(files["word/styles.xml"]).toBeTruthy();
    expect(files["word/numbering.xml"]).toBeTruthy();
    expect(files["word/_rels/document.xml.rels"]).toBeTruthy();
  });

  it("declares a valid type/subtype for every part", async () => {
    const { files } = await loadDocx(
      await buildDocx({
        html: `<p>Hi</p><p><img src="data:image/png;base64,${PNG_1PX}"></p>`,
      })
    );
    const contentTypes = files["[Content_Types].xml"];
    const declared = [...contentTypes.matchAll(/ContentType="([^"]*)"/g)];
    expect(declared.length).toBeGreaterThan(0);
    for (const [, type] of declared) {
      expect(type).toMatch(/^[\w.+-]+\/[\w.+-]+$/);
    }
    expect(contentTypes).toContain(
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    );
  });

  it("produces well-formed XML in every part", async () => {
    const blob = await buildDocx({ html: SAMPLE_HTML });
    const { files } = await loadDocx(blob);
    for (const name of Object.keys(files)) {
      if (name.endsWith(".rels") || name.endsWith(".xml")) {
        assertWellFormedXml(files[name]);
      }
    }
  });

  it("maps headings, bold, italic, lists, quotes, code, and tables to OOXML", async () => {
    const blob = await buildDocx({ html: SAMPLE_HTML });
    const { files } = await loadDocx(blob);
    const doc = files["word/document.xml"];
    expect(doc).toContain('<w:pStyle w:val="Heading1"/>');
    expect(doc).toContain("<w:b/>");
    expect(doc).toContain("<w:i/>");
    expect(doc).toContain("<w:numPr>");
    expect(doc).toContain('<w:numId w:val="1"/>');
    expect(doc).toContain('<w:numId w:val="2"/>');
    expect(doc).toContain('<w:ind w:left="720"/>');
    expect(doc).toContain('<w:shd w:val="clear" w:fill="F2F2F2"/>');
    expect(doc).toContain("<w:tbl>");
    expect(doc).toContain("<w:tr>");
    expect(doc).toContain("<w:tc>");
    expect(doc).toContain('<w:t xml:space="preserve">Chapter</w:t>');
    expect(doc).toContain('<w:t xml:space="preserve">const x = 1;</w:t>');
  });
});

describe("buildDocx — tracked changes", () => {
  const HTML = "<p>The cat sat.</p><p>The dog ran.</p>";
  const REVISIONS = [
    { offset: 17, length: 3, suggestion: "hound" }, // "dog" in second paragraph
  ];

  it("emits w:del/w:ins with author, ISO date, and unique ids", async () => {
    const blob = await buildDocx({
      html: HTML,
      revisions: REVISIONS,
      author: "Lex",
      trackChanges: true,
    });
    const { files } = await loadDocx(blob);
    const doc = files["word/document.xml"];
    const delMatches = [...doc.matchAll(/<w:del /g)];
    const insMatches = [...doc.matchAll(/<w:ins /g)];
    expect(delMatches.length).toBe(1);
    expect(insMatches.length).toBe(1);
    expect(doc).toContain('<w:delText xml:space="preserve">dog</w:delText>');
    expect(doc).toContain('<w:t xml:space="preserve">hound</w:t>');
    expect(doc).toContain('w:author="Lex"');
    expect(doc).toMatch(/w:date="\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z"/);
    const delIds = [...doc.matchAll(/<w:del w:id="(\d+)"/g)].map((m) => m[1]);
    const insIds = [...doc.matchAll(/<w:ins w:id="(\d+)"/g)].map((m) => m[1]);
    // each revision pair shares one id; ids must be unique across revisions
    expect(new Set(delIds).size).toBe(delIds.length);
    expect(new Set(insIds).size).toBe(insIds.length);
    expect(delIds).toEqual(insIds);
  });

  it("places revisions in the correct paragraph", async () => {
    const blob = await buildDocx({
      html: HTML,
      revisions: REVISIONS,
      trackChanges: true,
    });
    const { files } = await loadDocx(blob);
    const doc = files["word/document.xml"];
    const delIndex = doc.indexOf('<w:delText xml:space="preserve">dog</w:delText>');
    const catIndex = doc.indexOf('<w:t xml:space="preserve">The cat sat.</w:t>');
    const secondParagraph = doc.indexOf("<w:p>", doc.indexOf("</w:p>"));
    expect(delIndex).toBeGreaterThan(catIndex);
    expect(delIndex).toBeGreaterThan(secondParagraph);
    expect(doc).toContain('<w:t xml:space="preserve">The </w:t>');
    expect(doc).not.toContain('<w:delText xml:space="preserve">cat</w:delText>');
  });

  it("uses the configured author name", async () => {
    const blob = await buildDocx({
      html: HTML,
      revisions: REVISIONS,
      author: "Jane Writer",
      trackChanges: true,
    });
    const { files } = await loadDocx(blob);
    expect(files["word/document.xml"]).toContain('w:author="Jane Writer"');
  });

  it("exports clean when trackChanges is disabled", async () => {
    const blob = await buildDocx({
      html: HTML,
      revisions: REVISIONS,
      trackChanges: false,
    });
    const { files } = await loadDocx(blob);
    const doc = files["word/document.xml"];
    expect(doc).not.toContain("<w:ins");
    expect(doc).not.toContain("<w:del");
    expect(doc).toContain('<w:t xml:space="preserve">The dog ran.</w:t>');
  });

  it("splits multi-paragraph replacements into separate paragraphs", async () => {
    const blob = await buildDocx({
      html: "<p>The dog ran.</p>",
      revisions: [{ offset: 4, length: 3, suggestion: "hound\nfled" }],
      trackChanges: true,
    });
    const { files } = await loadDocx(blob);
    const doc = files["word/document.xml"];
    expect((doc.match(/<w:ins /g) || []).length).toBe(2);
    expect(doc).toContain('<w:t xml:space="preserve">hound</w:t>');
    expect(doc).toContain('<w:t xml:space="preserve">fled</w:t>');
  });

  it("ignores out-of-range and zero-length revisions", async () => {
    const blob = await buildDocx({
      html: HTML,
      revisions: [
        { offset: 999, length: 3, suggestion: "x" },
        { offset: 5, length: 0, suggestion: "y" },
        REVISIONS[0],
      ],
      trackChanges: true,
    });
    const { files } = await loadDocx(blob);
    expect((files["word/document.xml"].match(/<w:del /g) || []).length).toBe(1);
  });

  it("marks the right word after line breaks and keeps the breaks", async () => {
    const html = "<p>One<br><br>two teh end.</p>";
    const offset = buildPlainText(html).indexOf("teh");
    expect(offset).toBe("One\ntwo ".length);
    const blob = await buildDocx({
      html,
      revisions: [{ offset, length: 3, suggestion: "the" }],
      trackChanges: true,
    });
    const { files } = await loadDocx(blob);
    const xml = files["word/document.xml"];
    assertWellFormedXml(xml);
    expect(xml).toContain('<w:delText xml:space="preserve">teh</w:delText>');
    expect(xml).toContain(
      '<w:t xml:space="preserve">One</w:t></w:r><w:r><w:br/></w:r><w:r><w:br/></w:r><w:r><w:t xml:space="preserve">two </w:t>'
    );
  });

  it("keeps both breaks when the change starts right after them", async () => {
    const blob = await buildDocx({
      html: "<p>One<br><br>teh end.</p>",
      revisions: [{ offset: 4, length: 3, suggestion: "the" }],
      trackChanges: true,
    });
    const { files } = await loadDocx(blob);
    expect(files["word/document.xml"]).toMatch(
      /<w:r><w:br\/><\/w:r><w:r><w:br\/><\/w:r><w:del /
    );
  });

  it.each([
    ["directly after the change", "<p>teh[] end</p>", "the", "ins>[] end"],
    ["directly before the change", "<p>[]teh end</p>", "the", "[]<del"],
    ["inside the changed range", "<p>te[]h end</p>", "the", "ins>[] end"],
    ["after a removal", "<p>teh[] end</p>", "", "del>[] end"],
  ])("keeps math and images %s", async (_, html, suggestion, expected) => {
    for (const node of [
      '<span data-type="inline-math" data-latex="x"></span>',
      '<img src="https://example.com/a.png">',
    ]) {
      const blob = await buildDocx({
        html: html.replace("[]", node),
        revisions: [{ offset: 0, length: 3, suggestion }],
        trackChanges: true,
      });
      const { files } = await loadDocx(blob);
      const outline = files["word/document.xml"]
        .replace(/\\\(x\\\)|\[image\]/g, "[]")
        .replace(/<(\/?)w:(ins|del)\b[^>]*>/g, "<$1$2>")
        .replace(/<\/?w:[^>]*>/g, "");
      expect(outline).toContain(expected);
      expect(outline).toContain("<del>teh</del>");
    }
  });

  it("tracks a break inside a deleted range as a break", async () => {
    const blob = await buildDocx({
      html: "<p>One<br>two end.</p>",
      revisions: [{ offset: 0, length: 7, suggestion: "Both" }],
      trackChanges: true,
    });
    const { files } = await loadDocx(blob);
    expect(files["word/document.xml"]).toContain(
      '<w:delText xml:space="preserve">One</w:delText></w:r><w:r><w:br/></w:r><w:r><w:delText xml:space="preserve">two</w:delText></w:r></w:del>'
    );
  });

  it("keeps tracked changes aligned around code blocks without mutating code", async () => {
    const html =
      "<p>teh first</p><pre><code>code line</code></pre><p>teh second</p>";
    const plain = buildPlainText(html);
    expect(plain).toBe("teh first\nteh second");
    const revisions = [
      { offset: plain.indexOf("teh first"), length: 3, suggestion: "the" },
      { offset: plain.indexOf("teh second"), length: 3, suggestion: "the" },
    ];
    const blob = await buildDocx({
      html,
      revisions,
      author: "Lex",
      trackChanges: true,
    });
    const { files } = await loadDocx(blob);
    const doc = files["word/document.xml"];
    assertWellFormedXml(doc);
    expect((doc.match(/<w:del /g) || []).length).toBe(2);
    expect((doc.match(/<w:ins /g) || []).length).toBe(2);
    expect((doc.match(/<w:delText xml:space="preserve">teh<\/w:delText>/g) || []).length).toBe(2);
    expect(doc).toContain('<w:t xml:space="preserve"> first</w:t>');
    expect(doc).toContain('<w:t xml:space="preserve"> second</w:t>');
    expect(doc).toContain('<w:t xml:space="preserve">code line</w:t>');
    expect(doc).not.toContain('<w:delText xml:space="preserve">code');
  });
});

describe("buildDocx — content mapping", () => {
  it("preserves spaces at the edges of every text run", async () => {
    const html = "<p>Hello <strong>bold</strong> teh  end</p>";
    const offset = buildPlainText(html).indexOf("teh ");
    const blob = await buildDocx({
      html,
      revisions: [{ offset, length: 4, suggestion: "the " }],
      trackChanges: true,
    });
    const { files } = await loadDocx(blob);
    const doc = new DOMParser().parseFromString(files["word/document.xml"], "text/xml");
    const runs = [
      ...doc.getElementsByTagName("w:t"),
      ...doc.getElementsByTagName("w:delText"),
    ];
    expect(runs.map((run) => run.textContent)).toEqual([
      "Hello ",
      "bold",
      " ",
      "the ",
      " end",
      "teh ",
    ]);
    for (const run of runs) {
      expect(run.getAttribute("xml:space"), run.textContent).toBe("preserve");
    }
  });

  it("exports a line break as a Word line break", async () => {
    const blob = await buildDocx({ html: "<p>One<br>two</p>" });
    const { files } = await loadDocx(blob);
    expect(files["word/document.xml"]).toContain(
      '<w:t xml:space="preserve">One</w:t></w:r><w:r><w:br/></w:r><w:r><w:t xml:space="preserve">two</w:t>'
    );
  });

  it("renders math as LaTeX text and skips it in plain text", async () => {
    const html =
      '<p>Mass <span data-type="inline-math" data-latex="E = mc^2">m</span>.</p>' +
      '<div data-type="block-math" data-latex="a^2 + b^2 = c^2"></div>';
    expect(buildPlainText(html)).toBe("Mass .\n");
    const blob = await buildDocx({ html });
    const { files } = await loadDocx(blob);
    const doc = files["word/document.xml"];
    expect(doc).toContain("\\(E = mc^2\\)");
    expect(doc).toContain("\\[a^2 + b^2 = c^2\\]");
    expect(doc).not.toContain("data-type");
  });

  it("renders task lists with check markers", async () => {
    const html =
      '<ul data-type="taskList">' +
      '<li data-type="taskItem" data-checked="true"><label><input type="checkbox" checked="checked"><span></span></label><div><p>Done</p></div></li>' +
      '<li data-type="taskItem" data-checked="false"><label><input type="checkbox"><span></span></label><div><p>TODO</p></div></li>' +
      "</ul>";
    const blob = await buildDocx({ html });
    const { files } = await loadDocx(blob);
    const doc = files["word/document.xml"];
    expect(doc).toContain("☑ ");
    expect(doc).toContain('<w:t xml:space="preserve">Done</w:t>');
    expect(doc).toContain("☐ ");
    expect(doc).toContain('<w:t xml:space="preserve">TODO</w:t>');
  });

  it("embeds base64 images as media and placeholders for remote ones", async () => {
    const gif1px = "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
    const html =
      `<p><img src="data:image/png;base64,${PNG_1PX}" alt="a"></p>` +
      `<p>Text <img src="https://example.com/x.png" alt="b"> here</p>` +
      `<p><img src="data:image/gif;base64,${gif1px}" alt="c"></p>`;
    const blob = await buildDocx({ html });
    const { zip, files } = await loadDocx(blob);
    expect(files["word/media/image1.png"]).toBeTruthy();
    expect(files["word/media/image2.gif"]).toBeTruthy();
    const doc = files["word/document.xml"];
    expect(doc).toContain("<w:drawing>");
    expect(doc).toContain('r:embed="rId3"');
    expect(doc).toContain("[image]");
    expect(files["word/_rels/document.xml.rels"]).toContain(
      'Target="media/image1.png"'
    );
    expect(files["[Content_Types].xml"]).toContain(
      '<Default Extension="png" ContentType="image/png"/>'
    );
    expect(files["[Content_Types].xml"]).toContain(
      '<Default Extension="gif" ContentType="image/gif"/>'
    );
    const png = await zip.file("word/media/image1.png").async("uint8array");
    expect(png[0]).toBe(0x89); // PNG magic byte
  });

  it("embeds block-level images (TipTap serializes <img> outside <p>)", async () => {
    // TipTap's Image node with inline:false emits the <img> as a block element
    // between paragraphs, not wrapped in <p>.
    const html =
      `<p>Before</p>` +
      `<img src="data:image/jpeg;base64,${JPEG_1PX}" alt="d">` +
      `<p>After</p>`;
    const blob = await buildDocx({ html });
    const { zip, files } = await loadDocx(blob);
    expect(files["word/media/image1.jpeg"]).toBeTruthy();
    const doc = files["word/document.xml"];
    expect(doc).toContain("<w:drawing>");
    expect(doc).toContain('r:embed="rId3"');
    expect(files["word/_rels/document.xml.rels"]).toContain(
      'Target="media/image1.jpeg"'
    );
    expect(files["[Content_Types].xml"]).toContain(
      '<Default Extension="jpeg" ContentType="image/jpeg"/>'
    );
    const jpeg = await zip.file("word/media/image1.jpeg").async("uint8array");
    expect(jpeg[0]).toBe(0xff); // JPEG magic byte
    expect(jpeg[1]).toBe(0xd8);
  });

  it("handles an empty document", async () => {
    const blob = await buildDocx({
      html: "",
      trackChanges: true,
      revisions: [{ offset: 0, length: 1, suggestion: "x" }],
    });
    const { files } = await loadDocx(blob);
    assertWellFormedXml(files["word/document.xml"]);
  });
});
