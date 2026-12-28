// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import JSZip from "jszip";
import {
  MAX_DOCX_COMPRESSED_BYTES,
  MAX_DOCX_ENTRIES,
  MAX_DOCX_IMAGE_BYTES,
  MAX_DOCX_UNCOMPRESSED_BYTES,
  MAX_DOCX_XML_BYTES,
  MAX_DOCX_XML_DEPTH,
  createXmlDepthScanner,
  docxToHtml,
} from "../docxImport.js";

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="png" ContentType="image/png"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;

const RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

function makeDocx(documentXml, extraParts = {}) {
  const zip = new JSZip();
  zip.file("[Content_Types].xml", CONTENT_TYPES);
  zip.folder("_rels").file(".rels", RELS);
  zip.folder("word").file("document.xml", documentXml);
  for (const [path, content] of Object.entries(extraParts)) {
    zip.file(path, content);
  }
  return zip.generateAsync({ type: "arraybuffer" });
}

const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function relsWithImage() {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
  <Relationship Id="rId7" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/>
</Relationships>`;
}

describe("docxToHtml", () => {
  it("maps headings, paragraphs, and run formatting", async () => {
    const xml = `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
      <w:body>
        <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Title Here</w:t></w:r></w:p>
        <w:p><w:r><w:t>Plain and </w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>bold</w:t></w:r><w:r><w:t> and </w:t></w:r><w:r><w:rPr><w:i/></w:rPr><w:t>italic</w:t></w:r><w:r><w:t>.</w:t></w:r></w:p>
      </w:body>
    </w:document>`;
    const { html } = await docxToHtml(await makeDocx(xml));
    expect(html).toContain("<h1");
    expect(html).toContain("Title Here");
    expect(html).toContain("<strong>bold</strong>");
    expect(html).toContain("<em>italic</em>");
  });

  it("maps bulleted and numbered lists", async () => {
    const xml = `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
      <w:body>
        <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>First</w:t></w:r></w:p>
        <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>Second</w:t></w:r></w:p>
        <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr></w:pPr><w:r><w:t>Numbered</w:t></w:r></w:p>
      </w:body>
    </w:document>`;
    const numbering = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:abstractNum w:abstractNumId="0">
    <w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="\u2022"/><w:lvlJc w:val="left"/></w:lvl>
  </w:abstractNum>
  <w:abstractNum w:abstractNumId="1">
    <w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/><w:lvlJc w:val="left"/></w:lvl>
  </w:abstractNum>
  <w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>
  <w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num>
</w:numbering>`;
    const { html } = await docxToHtml(
      await makeDocx(xml, { "word/numbering.xml": numbering })
    );
    expect(html).toContain("<ul>");
    expect(html).toContain("<li>First</li>");
    expect(html).toContain("<li>Second</li>");
    expect(html).toContain("<ol>");
    expect(html).toContain("<li>Numbered</li>");
  });

  it("maps tables", async () => {
    const xml = `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
      <w:body>
        <w:tbl>
          <w:tr><w:tc><w:p><w:r><w:t>Head</w:t></w:r></w:p></w:tc></w:tr>
          <w:tr><w:tc><w:p><w:r><w:t>Cell</w:t></w:r></w:p></w:tc></w:tr>
        </w:tbl>
      </w:body>
    </w:document>`;
    const { html } = await docxToHtml(await makeDocx(xml));
    expect(html).toContain("<table>");
    expect(html).toContain("<tr>");
    expect(html).toContain("<td>");
    expect(html).toContain("Head");
    expect(html).toContain("Cell");
  });

  it("keeps w:ins content and drops w:del content", async () => {
    const xml = `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
      <w:body>
        <w:p>
          <w:r><w:t>The </w:t></w:r>
          <w:del w:id="1" w:author="Lex" w:date="2026-08-04T00:00:00Z"><w:r><w:delText>old</w:delText></w:r></w:del>
          <w:ins w:id="1" w:author="Lex" w:date="2026-08-04T00:00:00Z"><w:r><w:t>new</w:t></w:r></w:ins>
          <w:r><w:t> word.</w:t></w:r>
        </w:p>
      </w:body>
    </w:document>`;
    const { html } = await docxToHtml(await makeDocx(xml));
    expect(html).toContain("The new word.");
    expect(html).not.toContain("old");
  });

  it("embeds images as base64 data URIs", async () => {
    const xml = `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
        xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
        xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
        xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
      <w:body>
        <w:p>
          <w:r><w:drawing><wp:inline><a:graphic><a:graphicData>
            <pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
              <pic:blipFill><a:blip r:embed="rId7"/></pic:blipFill>
            </pic:pic>
          </a:graphicData></a:graphic></wp:inline></w:drawing></w:r>
        </w:p>
      </w:body>
    </w:document>`;
    const pngBytes = Uint8Array.from(atob(PNG_BASE64), (c) => c.charCodeAt(0));
    const { html } = await docxToHtml(
      await makeDocx(xml, {
        "word/_rels/document.xml.rels": relsWithImage(),
        "word/media/image1.png": pngBytes,
      })
    );
    expect(html).toContain(`<img src="data:image/png;base64,${PNG_BASE64}"`);
  });

  it("prefers the PNG of a Word EMF+PNG blip pair", async () => {
    const emfBytes = new Uint8Array([0x01, 0x00, 0x00, 0x00, 0x88, 0x00]);
    const pngBytes = Uint8Array.from(atob(PNG_BASE64), (c) => c.charCodeAt(0));
    const xml = `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
        xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
        xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
        xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
      <w:body>
        <w:p>
          <w:r><w:drawing><wp:inline><a:graphic><a:graphicData>
            <pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
              <pic:blipFill>
                <a:blip r:embed="rId8"/>
                <a:blip r:embed="rId7"/>
              </pic:blipFill>
            </pic:pic>
          </a:graphicData></a:graphic></wp:inline></w:drawing></w:r>
        </w:p>
      </w:body>
    </w:document>`;
    const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
  <Relationship Id="rId7" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/>
  <Relationship Id="rId8" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image2.emf"/>
</Relationships>`;
    const { html } = await docxToHtml(
      await makeDocx(xml, {
        "word/_rels/document.xml.rels": rels,
        "word/media/image1.png": pngBytes,
        "word/media/image2.emf": emfBytes,
      })
    );
    expect(html).toContain(`<img src="data:image/png;base64,${PNG_BASE64}"`);
    expect(html).not.toContain("data:image/x-emf");
    expect(html).not.toContain("data:null");
    expect((html.match(/<img /g) || []).length).toBe(1);
  });

  it("drops non-renderable images and sniffs the mime from bytes", async () => {
    const webpBytes = new Uint8Array([
      0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
      0x56, 0x50, 0x38, 0x20,
    ]);
    const xml = `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
        xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
        xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
        xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
      <w:body>
        <w:p>
          <w:r><w:drawing><wp:inline><a:graphic><a:graphicData>
            <pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
              <pic:blipFill><a:blip r:embed="rId7"/></pic:blipFill>
            </pic:pic>
          </a:graphicData></a:graphic></wp:inline></w:drawing></w:r>
        </w:p>
      </w:body>
    </w:document>`;
    const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
  <Relationship Id="rId7" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.webp"/>
</Relationships>`;
    // no <Default Extension="webp"> in content types — bytes must decide
    const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;
    const zip = new JSZip();
    zip.file("[Content_Types].xml", contentTypes);
    zip.folder("_rels").file(".rels", RELS);
    zip.folder("word").file("document.xml", xml);
    zip.file("word/_rels/document.xml.rels", rels);
    zip.file("word/media/image1.webp", webpBytes);
    const { html } = await docxToHtml(
      await zip.generateAsync({ type: "arraybuffer" })
    );
    expect(html).toContain(`<img src="data:image/webp;base64,`);
    expect(html).not.toContain("data:null");
  });

  it("drops an EMF-only drawing entirely", async () => {
    const emfBytes = new Uint8Array([0x01, 0x00, 0x00, 0x00, 0x88, 0x00]);
    const xml = `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
        xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
        xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
        xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
      <w:body>
        <w:p><w:r><w:t>Kept</w:t></w:r></w:p>
        <w:p>
          <w:r><w:drawing><wp:inline><a:graphic><a:graphicData>
            <pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
              <pic:blipFill><a:blip r:embed="rId7"/></pic:blipFill>
            </pic:pic>
          </a:graphicData></a:graphic></wp:inline></w:drawing></w:r>
        </w:p>
      </w:body>
    </w:document>`;
    const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
  <Relationship Id="rId7" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.emf"/>
</Relationships>`;
    const { html } = await docxToHtml(
      await makeDocx(xml, {
        "word/_rels/document.xml.rels": rels,
        "word/media/image1.emf": emfBytes,
      })
    );
    expect(html).toContain("Kept");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("data:null");
  });

  it("survives Word math (OMML) without breaking surrounding text", async () => {
    const xml = `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
        xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">
      <w:body>
        <w:p>
          <w:r><w:t>Before </w:t></w:r>
          <m:oMathPara><m:oMath><m:r><m:t>x=1</m:t></m:r></m:oMath></m:oMathPara>
          <w:r><w:t> after.</w:t></w:r>
        </w:p>
      </w:body>
    </w:document>`;
    const { html } = await docxToHtml(await makeDocx(xml));
    expect(html).toContain("Before");
    expect(html).toContain("after.");
  });

  it("rejects a non-docx payload", async () => {
    const garbage = new TextEncoder().encode("this is not a zip").buffer;
    await expect(docxToHtml(garbage)).rejects.toThrow();
  });

  it("round-trips a Lexicon DOCX export back into HTML", async () => {
    const { buildDocx } = await import("../docxExport.js");
    const html =
      `<h2>Chapter</h2><p>Hello <strong>bold</strong> world.</p>` +
      `<ul><li><p>One</p></li></ul><table><tbody><tr><th>H</th><td>C</td></tr></tbody></table>`;
    const blob = await buildDocx({ html, trackChanges: false });
    const { html: imported } = await docxToHtml(await blob.arrayBuffer());
    expect(imported).toContain("<h2");
    expect(imported).toContain("Chapter");
    expect(imported).toContain("<strong>bold</strong>");
    expect(imported).toContain("<ul>");
    expect(imported).toContain("<li>One</li>");
    expect(imported).toContain("<table>");
    expect(imported).toContain("C");
  });
});

describe("docxToHtml defensive caps", () => {
  it("exports expected DOCX limit constants", () => {
    expect(MAX_DOCX_COMPRESSED_BYTES).toBe(25 * 1024 * 1024);
    expect(MAX_DOCX_ENTRIES).toBe(1_000);
    expect(MAX_DOCX_UNCOMPRESSED_BYTES).toBe(100 * 1024 * 1024);
    expect(MAX_DOCX_XML_BYTES).toBe(20 * 1024 * 1024);
    expect(MAX_DOCX_XML_DEPTH).toBe(256);
    expect(MAX_DOCX_IMAGE_BYTES).toBe(25 * 1024 * 1024);
  });

  it("rejects payloads exceeding MAX_DOCX_COMPRESSED_BYTES before parsing", async () => {
    const oversized = { byteLength: MAX_DOCX_COMPRESSED_BYTES + 1 };
    await expect(docxToHtml(oversized)).rejects.toThrow(/25 MB/i);
  });

  it("rejects archives exceeding MAX_DOCX_ENTRIES", async () => {
    const zip = new JSZip();
    for (let i = 0; i <= MAX_DOCX_ENTRIES; i += 1) {
      zip.file(`extra/${i}.txt`, "x");
    }
    const buf = await zip.generateAsync({ type: "arraybuffer", compression: "STORE" });
    await expect(docxToHtml(buf)).rejects.toThrow(/too many entries/i);
  });

  it("rejects XML archives with excessive nesting depth before mammoth parses", async () => {
    const depth = MAX_DOCX_XML_DEPTH + 10;
    const nested = `${"<w:r>".repeat(depth)}<w:t>deep</w:t>${"</w:r>".repeat(depth)}`;
    const xml = `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p>${nested}</w:p></w:body></w:document>`;
    await expect(docxToHtml(await makeDocx(xml))).rejects.toThrow(/nesting|depth/i);
  });

  it("accepts comments, CDATA, processing instructions, doctype, and self-closing tags", async () => {
    const selfClosing = "<w:b/><w:i/>".repeat(MAX_DOCX_XML_DEPTH + 50);
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE w:document [<!ENTITY unused "ignored">]>
<!-- ${"<fake>".repeat(400)} -->
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:r><w:rPr>${selfClosing}</w:rPr><w:t>Safe text</w:t></w:r></w:p>
  </w:body>
</w:document>`;
    const customXml = `<?xml version="1.0" encoding="UTF-8"?>
<root><![CDATA[${"<x>".repeat(300)}]]></root>`;
    const { html } = await docxToHtml(
      await makeDocx(xml, { "customXml/item1.xml": customXml }),
    );
    expect(html).toContain("Safe text");
  });

  it("rejects highly compressed zip bombs exceeding MAX_DOCX_UNCOMPRESSED_BYTES", async () => {
    // 101 MiB of zeros compresses to ~100 KiB via DEFLATE.
    const zip = new JSZip();
    zip.file("[Content_Types].xml", CONTENT_TYPES);
    zip.folder("_rels").file(".rels", RELS);
    zip.folder("word").file(
      "document.xml",
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>ok</w:t></w:r></w:p></w:body></w:document>',
    );
    zip.file("word/bomb.bin", new Uint8Array(MAX_DOCX_UNCOMPRESSED_BYTES + 1024));
    const buf = await zip.generateAsync({
      type: "arraybuffer",
      compression: "DEFLATE",
      compressionOptions: { level: 6 },
    });
    expect(buf.byteLength).toBeLessThan(MAX_DOCX_COMPRESSED_BYTES);
    await expect(docxToHtml(buf)).rejects.toThrow(/size limit|uncompressed|too large/i);
  });

  it("rejects embedded media totaling more than MAX_DOCX_IMAGE_BYTES", async () => {
    const big = new Uint8Array(13 * 1024 * 1024);
    const xml = `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>img</w:t></w:r></w:p></w:body></w:document>`;
    const buf = await makeDocx(xml, {
      "word/media/a.png": big,
      "word/media/b.png": big,
    });
    // Compress so the outer zip stays under MAX_DOCX_COMPRESSED_BYTES.
    const zip = await JSZip.loadAsync(buf);
    const compressed = await zip.generateAsync({
      type: "arraybuffer",
      compression: "DEFLATE",
      compressionOptions: { level: 6 },
    });
    expect(compressed.byteLength).toBeLessThan(MAX_DOCX_COMPRESSED_BYTES);
    await expect(docxToHtml(compressed)).rejects.toThrow(/image/i);
  });

  it("rejects excessive XML nesting after DOCTYPE comment or PI containing an unpaired quote", async () => {
    const depth = MAX_DOCX_XML_DEPTH + 10;
    const nested = `${"<w:r>".repeat(depth)}<w:t>deep</w:t>${"</w:r>".repeat(depth)}`;
    const commentXml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE w:document [<!-- don't -->]>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p>${nested}</w:p></w:body></w:document>`;
    await expect(docxToHtml(await makeDocx(commentXml))).rejects.toThrow(/nesting|depth/i);

    const piXml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE w:document [<?pi it's ?>]>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p>${nested}</w:p></w:body></w:document>`;
    await expect(docxToHtml(await makeDocx(piXml))).rejects.toThrow(/nesting|depth/i);
  });

  it("imports valid XML containing DOCTYPE comment with an unpaired quote", async () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE w:document [<!-- don't -->]>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body><w:p><w:r><w:t>Valid body</w:t></w:r></w:p></w:body>
</w:document>`;
    const { html } = await docxToHtml(await makeDocx(xml));
    expect(html).toContain("Valid body");
  });

  it("handles 1-byte chunks with split DOCTYPE comment/PI delimiters and a leading empty chunk before UTF-16LE BOM", () => {
    const encodeUtf16LeWithBom = (str) => {
      const out = new Uint8Array(2 + str.length * 2);
      out[0] = 0xff;
      out[1] = 0xfe;
      for (let i = 0; i < str.length; i += 1) {
        const code = str.charCodeAt(i);
        out[2 + i * 2] = code & 0xff;
        out[2 + i * 2 + 1] = (code >> 8) & 0xff;
      }
      return out;
    };

    const deepXml =
      `<!DOCTYPE w:document [<!-- don't --><?pi it's ?>]>` +
      `<w:document>${"<w:r>".repeat(MAX_DOCX_XML_DEPTH + 1)}${"</w:r>".repeat(MAX_DOCX_XML_DEPTH + 1)}</w:document>`;
    const deepBytes = encodeUtf16LeWithBom(deepXml);
    const deepScanner = createXmlDepthScanner(MAX_DOCX_XML_DEPTH);
    expect(() => {
      deepScanner.push(new Uint8Array(0));
      for (let i = 0; i < deepBytes.length; i += 1) {
        deepScanner.push(deepBytes.subarray(i, i + 1));
      }
      deepScanner.finish();
    }).toThrow(/nesting|depth/i);

    const safeXml =
      `<!DOCTYPE w:document [<!-- don't ]> --><?pi it's ]> ?>]>` +
      `<w:document><w:body><w:p><w:r><w:t>ok</w:t></w:r></w:p></w:body></w:document>`;
    const safeBytes = encodeUtf16LeWithBom(safeXml);
    const safeScanner = createXmlDepthScanner(MAX_DOCX_XML_DEPTH);
    expect(() => {
      safeScanner.push(new Uint8Array(0));
      for (let i = 0; i < safeBytes.length; i += 1) {
        safeScanner.push(safeBytes.subarray(i, i + 1));
      }
      safeScanner.finish();
    }).not.toThrow();
  });

  it("reports archive uncompressed-size error when a media entry hits the cumulative archive cap", async () => {
    const zip = new JSZip();
    zip.file("[Content_Types].xml", CONTENT_TYPES);
    zip.folder("_rels").file(".rels", RELS);
    zip.folder("word").file(
      "document.xml",
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>ok</w:t></w:r></w:p></w:body></w:document>',
    );
    // 95 MiB non-media padding + 6 MiB media (well under 25 MiB image cap) = 101 MiB total.
    const padChunk = new Uint8Array(19 * 1024 * 1024);
    for (let i = 0; i < 5; i += 1) {
      zip.file(`word/pad${i}.bin`, padChunk);
    }
    zip.file("word/media/pic.png", new Uint8Array(6 * 1024 * 1024));
    const buf = await zip.generateAsync({
      type: "arraybuffer",
      compression: "DEFLATE",
      compressionOptions: { level: 6 },
    });
    // Spoof Central Directory uncompressedSize for word/media/pic.png to 100 bytes so
    // declaredTotal stays under 100 MiB and the streaming archive cap runs on the real 6 MiB media.
    const bytes = new Uint8Array(buf);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const decoder = new TextDecoder("utf-8");
    for (let pos = 0; pos <= bytes.length - 46; pos += 1) {
      if (
        bytes[pos] === 0x50 &&
        bytes[pos + 1] === 0x4b &&
        bytes[pos + 2] === 0x01 &&
        bytes[pos + 3] === 0x02
      ) {
        const nameLen = view.getUint16(pos + 28, true);
        if (pos + 46 + nameLen <= bytes.length) {
          const name = decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
          if (name === "word/media/pic.png") {
            view.setUint32(pos + 24, 100, true);
          }
        }
      }
    }
    expect(buf.byteLength).toBeLessThan(MAX_DOCX_COMPRESSED_BYTES);
    await expect(docxToHtml(buf)).rejects.toThrow(/uncompressed size limit/i);
  });

  it("rejects deeply nested or oversized non-.xml parts referenced by .rels or [Content_Types].xml", async () => {
    const depth = MAX_DOCX_XML_DEPTH + 10;
    const deepDoc = `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p>${"<w:r>".repeat(depth)}<w:t>deep</w:t>${"</w:r>".repeat(depth)}</w:p></w:body></w:document>`;

    // .rels targets word/doc.bin (no .xml extension).
    const relsZip = new JSZip();
    relsZip.file("[Content_Types].xml", CONTENT_TYPES);
    relsZip.folder("_rels").file(
      ".rels",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/doc.bin"/>
</Relationships>`,
    );
    relsZip.file("word/doc.bin", deepDoc);
    await expect(
      docxToHtml(await relsZip.generateAsync({ type: "arraybuffer" })),
    ).rejects.toThrow(/nesting|depth/i);

    // [Content_Types].xml declares Default extension="dat" as application/xml.
    const defaultCtZip = new JSZip();
    defaultCtZip.file(
      "[Content_Types].xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="dat" ContentType="application/xml"/>
</Types>`,
    );
    defaultCtZip.folder("_rels").file(".rels", RELS);
    defaultCtZip.folder("word").file(
      "document.xml",
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>ok</w:t></w:r></w:p></w:body></w:document>',
    );
    defaultCtZip.file("word/extra.dat", deepDoc);
    await expect(
      docxToHtml(await defaultCtZip.generateAsync({ type: "arraybuffer" })),
    ).rejects.toThrow(/nesting|depth/i);

    // [Content_Types].xml declares Override PartName="/word/custom.payload" as +xml.
    const overrideZip = new JSZip();
    overrideZip.file(
      "[Content_Types].xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/custom.payload" ContentType="application/vnd.test+xml"/>
</Types>`,
    );
    overrideZip.folder("_rels").file(".rels", RELS);
    overrideZip.folder("word").file(
      "document.xml",
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>ok</w:t></w:r></w:p></w:body></w:document>',
    );
    overrideZip.file("word/custom.payload", "x".repeat(MAX_DOCX_XML_BYTES + 1024));
    const overrideBuf = await overrideZip.generateAsync({
      type: "arraybuffer",
      compression: "DEFLATE",
      compressionOptions: { level: 6 },
    });
    expect(overrideBuf.byteLength).toBeLessThan(MAX_DOCX_COMPRESSED_BYTES);
    await expect(docxToHtml(overrideBuf)).rejects.toThrow(/XML entry exceeds|size limit/i);
  });

  it("rejects malformed [Content_Types].xml or .rels entries that produce a DOMParser parsererror", async () => {
    const badCtZip = new JSZip();
    badCtZip.file("[Content_Types].xml", "<Types><unclosed></Types>");
    badCtZip.folder("_rels").file(".rels", RELS);
    badCtZip.folder("word").file(
      "document.xml",
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>ok</w:t></w:r></w:p></w:body></w:document>',
    );
    await expect(
      docxToHtml(await badCtZip.generateAsync({ type: "arraybuffer" })),
    ).rejects.toThrow(/malformed|invalid.*xml|parse/i);

    const badRelsZip = new JSZip();
    badRelsZip.file("[Content_Types].xml", CONTENT_TYPES);
    badRelsZip.folder("_rels").file(".rels", "<Relationships><unclosed>");
    badRelsZip.folder("word").file(
      "document.xml",
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>ok</w:t></w:r></w:p></w:body></w:document>',
    );
    await expect(
      docxToHtml(await badRelsZip.generateAsync({ type: "arraybuffer" })),
    ).rejects.toThrow(/malformed|invalid.*xml|parse/i);
  });

  it("handles traversal and bad percent-escapes in .rels targets while allowing a 22 MB image", async () => {
    const zip = new JSZip();
    zip.file("[Content_Types].xml", CONTENT_TYPES);
    zip.folder("_rels").file(
      ".rels",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/customXml" Target="../escape.bin"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/customXml" Target="word/%ZZ.bin"/>
  <Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="word/media/large.png"/>
</Relationships>`,
    );
    zip.folder("word").file(
      "document.xml",
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Safe doc</w:t></w:r></w:p></w:body></w:document>',
    );
    zip.file("word/media/large.png", new Uint8Array(22 * 1024 * 1024));
    const buf = await zip.generateAsync({
      type: "arraybuffer",
      compression: "DEFLATE",
      compressionOptions: { level: 6 },
    });
    expect(buf.byteLength).toBeLessThan(MAX_DOCX_COMPRESSED_BYTES);
    const { html } = await docxToHtml(buf);
    expect(html).toContain("Safe doc");
  });

  it("handles uppercase metadata names, encoded/relative Override and %5c targets, leading-dot Default, whitespace-before-semicolon ContentType, and duplicate [Content_Types].xml", async () => {
    const depth = MAX_DOCX_XML_DEPTH + 10;
    const deepDoc = `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p>${"<w:r>".repeat(depth)}<w:t>deep</w:t>${"</w:r>".repeat(depth)}</w:p></w:body></w:document>`;
    const okDoc = '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>ok</w:t></w:r></w:p></w:body></w:document>';

    // Uppercase [CONTENT_TYPES].XML and Word/_Rels/Document.xml.RELS targeting non-.xml part.
    const upperZip = new JSZip();
    upperZip.file("[CONTENT_TYPES].XML", CONTENT_TYPES);
    upperZip.file("_RELS/.RELS", RELS);
    upperZip.file("word/document.xml", okDoc);
    upperZip.file(
      "Word/_Rels/Document.xml.RELS",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="comments.bin"/>
</Relationships>`,
    );
    upperZip.file("word/comments.bin", deepDoc);
    await expect(
      docxToHtml(await upperZip.generateAsync({ type: "arraybuffer" })),
    ).rejects.toThrow(/nesting|depth/i);

    // Percent-encoded and ./../ Override PartName.
    const overrideNormZip = new JSZip();
    overrideNormZip.file(
      "[Content_Types].xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/./sub/../my%20part.bin" ContentType="application/xml ; charset=utf-8"/>
</Types>`,
    );
    overrideNormZip.folder("_rels").file(".rels", RELS);
    overrideNormZip.folder("word").file("document.xml", okDoc);
    overrideNormZip.file("word/my part.bin", deepDoc);
    await expect(
      docxToHtml(await overrideNormZip.generateAsync({ type: "arraybuffer" })),
    ).rejects.toThrow(/nesting|depth/i);

    // %5c backslash in .rels Target.
    const backslashZip = new JSZip();
    backslashZip.file("[Content_Types].xml", CONTENT_TYPES);
    backslashZip.folder("_rels").file(
      ".rels",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word%5cdoc.bin"/>
</Relationships>`,
    );
    backslashZip.file("word/doc.bin", deepDoc);
    await expect(
      docxToHtml(await backslashZip.generateAsync({ type: "arraybuffer" })),
    ).rejects.toThrow(/nesting|depth/i);

    // Leading dot in Default Extension=".dat" and whitespace before semicolon in ContentType.
    const dotExtZip = new JSZip();
    dotExtZip.file(
      "[Content_Types].xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension=".dat" ContentType="application/vnd.custom+xml ; charset=utf-8"/>
</Types>`,
    );
    dotExtZip.folder("_rels").file(".rels", RELS);
    dotExtZip.folder("word").file("document.xml", okDoc);
    dotExtZip.file("word/extra.dat", deepDoc);
    await expect(
      docxToHtml(await dotExtZip.generateAsync({ type: "arraybuffer" })),
    ).rejects.toThrow(/nesting|depth/i);

    // Duplicate case-variant [Content_Types].xml entries must merge or reject.
    const dupZip = new JSZip();
    dupZip.file(
      "[Content_Types].xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/first.bin" ContentType="application/xml"/>
</Types>`,
    );
    dupZip.file(
      "[content_types].xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
</Types>`,
    );
    dupZip.folder("_rels").file(".rels", RELS);
    dupZip.folder("word").file("document.xml", okDoc);
    dupZip.file("word/first.bin", deepDoc);
    await expect(
      docxToHtml(await dupZip.generateAsync({ type: "arraybuffer" })),
    ).rejects.toThrow(/nesting|depth|duplicate/i);
  });
});
