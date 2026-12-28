// @vitest-environment jsdom
import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import {
  EXPORT_THEMES,
  getThemeById,
  buildExportHtml,
  printExportHtml,
} from "../exportThemes.js";
import katex from "katex";
import { MAX_LATEX_LENGTH } from "../mathematicsWithInputRules.js";

vi.mock("katex/dist/katex.min.css?inline", () => ({
  default:
    '@font-face{font-family:KaTeX_Main;src:url(fonts/KaTeX_Main-Regular.woff2) format("woff2"),url(/assets/KaTeX_Main-Regular-B22Nviop.woff2) format("woff2"),url(/node_modules/katex/dist/fonts/KaTeX_Main-Regular.woff2) format("woff2"),url(https://evil.example/katex.woff2)} .katex-test {} </style><script>alert(9)</script>',
}));

// The spy calls the real renderer, so tests can check both options and output.
vi.mock("katex", async (importOriginal) => {
  const { default: katex } = await importOriginal();
  return {
    default: { ...katex, renderToString: vi.fn(katex.renderToString) },
  };
});

// Returns only the sanitized caller CSS, without the base and KaTeX rules.
async function exportedCss(css) {
  const html = await buildExportHtml("<p>x</p>", `.lex-start{}${css}`);
  const start = html.indexOf(".lex-start{}") + ".lex-start{}".length;
  return html.slice(start, html.indexOf("\n@font-face{font-family:KaTeX_Main"));
}

async function printedCss(customCss) {
  const printPromise = printExportHtml(
    "<!doctype html><html><head></head><body><p>Doc</p></body></html>",
    { customCss }
  );
  const frame = document.querySelector('iframe[title="Lexicon print document"]');
  const styles = Array.from(frame.contentDocument.querySelectorAll("style"))
    .map((el) => el.textContent)
    .join("\n");
  const printWindow = frame.contentWindow;
  printWindow.print = () => printWindow.dispatchEvent(new Event("afterprint"));
  await printPromise;
  return styles;
}

describe("theme catalog", () => {
  it("exports four themes with unique ids and complete metadata", () => {
    expect(EXPORT_THEMES.length).toBe(4);
    const ids = new Set(EXPORT_THEMES.map((t) => t.id));
    expect(ids.size).toBe(EXPORT_THEMES.length);
    for (const theme of EXPORT_THEMES) {
      expect(theme.id).toBeTruthy();
      expect(theme.name).toBeTruthy();
      expect(theme.description).toBeTruthy();
      expect(theme.css).toContain("@media print");
    }
  });

  it("getThemeById resolves ids and returns null for unknown ids", () => {
    expect(getThemeById("academic").id).toBe("academic");
    expect(getThemeById("nope")).toBeNull();
  });

  it("academic theme numbers section headers and has running header/footer rules", () => {
    const css = getThemeById("academic").css;
    expect(css).toContain("counter-increment: lex-section");
    expect(css).toContain("@top-center");
    expect(css).toContain("@bottom-center");
    expect(css).toContain("Times New Roman");
  });

  it("novel theme has first-line indents and a drop cap rule", () => {
    const css = getThemeById("novel").css;
    expect(css).toContain("text-indent: 0.5in");
    expect(css).toContain("::first-letter");
    expect(css).toContain("Garamond");
  });

  it("minimal theme uses Inter and high-contrast blockquotes", () => {
    const css = getThemeById("minimal").css;
    expect(css).toContain("Inter");
    expect(css).toContain("border-left: 4px solid #16181d");
    expect(css).toContain("border-bottom: 3px solid #16181d");
  });

  it("executive theme has corporate bars and running header/footer rules", () => {
    const css = getThemeById("executive").css;
    expect(css).toContain("background: #16233e");
    expect(css).toContain("border-left: 6px solid #d9a441");
    expect(css).toContain("@top-center");
    expect(css).toContain("@bottom-right");
  });
});

describe("buildExportHtml", () => {
  it("wraps content in a standalone styled document", async () => {
    const html = await buildExportHtml(
      "<h1>Hello</h1><p>World</p>",
      getThemeById("academic").css
    );
    expect(html).toContain("<!DOCTYPE html>");
    expect(html).toContain('<meta charset="utf-8">');
    expect(html).toContain("<title>Document</title>");
    expect(html).toContain("<h1>Hello</h1>");
    expect(html).toContain("lex-export ProseMirror");
    expect(html).toContain("counter-increment: lex-section");
    expect(html).toContain("@page { margin: 1in; }");
  });

  it("accepts a custom title and empty css", async () => {
    const html = await buildExportHtml("<p>x</p>", "", "My Doc");
    expect(html).toContain("<title>My Doc</title>");
  });

  it("keeps flagged source words as text in the standalone document", async () => {
    const html = await buildExportHtml(
      '<p>The <span class="lex-error">teh</span> cat.</p>',
      ""
    );
    expect(html).toContain('class="lex-error">teh</span>');
    expect(html).not.toContain(".lex-error { display: none");
  });

  it("combines theme CSS with user custom CSS in exported HTML after theme rules", async () => {
    const themeCss = getThemeById("academic").css;
    const customCss =
      ".ProseMirror p { color: #ff0000 !important; font-size: 18px; }";
    const combinedCss = [themeCss, customCss].join("\n");
    const html = await buildExportHtml(
      "<h1>Title</h1><p>Test</p>",
      combinedCss,
      "Custom Test"
    );

    expect(html).toContain("counter-increment: lex-section");
    expect(html).toContain(
      ".ProseMirror p { color: #ff0000 !important; font-size: 18px; }"
    );
    const themeIndex = html.indexOf("counter-increment: lex-section");
    const customIndex = html.indexOf(
      ".ProseMirror p { color: #ff0000 !important; font-size: 18px; }"
    );
    expect(customIndex).toBeGreaterThan(themeIndex);
  });

  it("does not carry a selected theme into a later unthemed document", async () => {
    const themed = await buildExportHtml(
      "<h2>Heading</h2>",
      getThemeById("academic").css
    );
    const plain = await buildExportHtml("<h2>Heading</h2>", "");
    expect(themed).toContain("counter-increment: lex-section");
    expect(plain).not.toContain("counter-increment: lex-section");
  });

  it("escapes HTML breakouts in title and custom CSS while keeping CSS combinators", async () => {
    const css = ".ProseMirror > p { color: navy; } </style><script>alert(1)</script>";
    const html = await buildExportHtml(
      "<p>Safe</p>",
      css,
      'Doc </title><script>alert(2)</script>'
    );

    expect(html).toContain(".ProseMirror > p { color: navy; }");
    expect(html).not.toContain("</style><script>");
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).not.toContain("<script>alert(2)</script>");
    expect(html).toContain("<title>Doc &lt;/title&gt;&lt;script&gt;alert(2)&lt;/script&gt;</title>");
  });

  it("escapes style breakouts in KaTeX CSS", async () => {
    const html = await buildExportHtml("<p>Math</p>", "");
    expect(html).toContain(".katex-test {}");
    expect(html).toContain("url(fonts/KaTeX_Main-Regular.woff2)");
    expect(html).toContain("url(/assets/KaTeX_Main-Regular-B22Nviop.woff2)");
    expect(html).toContain(
      "url(/node_modules/katex/dist/fonts/KaTeX_Main-Regular.woff2)"
    );
    expect(html).not.toContain("https://evil.example/katex.woff2");
    expect(html).not.toContain("</style><script>");
    expect(html).not.toContain("<script>alert(9)</script>");
  });

  it("strips @import and external url() from theme and custom CSS", async () => {
    const css = [
      '@import url("https://evil.example/theme.css");',
      "@\\69mport \"https://evil.example/escaped.css\";",
      ".ProseMirror p { color: navy; background: url(https://evil.example/pixel.png); }",
      ".ProseMirror h1 { background: u\\72l(https://evil.example/escaped.png); }",
      ".ProseMirror h2 { background: url(//evil.example/protocol.png); }",
      ".ProseMirror h3 { background: url(fonts/KaTeX_Main-Regular.woff2); }",
    ].join("\n");
    const html = await buildExportHtml("<p>Safe</p>", css, "CSS");

    expect(html).toContain(".ProseMirror p { color: navy;");
    expect(html).toContain("url(fonts/KaTeX_Main-Regular.woff2)");
    expect(html).not.toMatch(/@import/i);
    expect(html).not.toContain("https://evil.example");
    expect(html).not.toContain("//evil.example");
    expect(html).not.toMatch(/\.ProseMirror h3 \{ background: url\(fonts\//);
  });

  it("strips quoted image-set URLs that do not use url()", async () => {
    const css = [
      'p { background-image: image-set("https://evil.example/x.png" 1x); }',
      'h1 { background-image: -webkit-image-set("https://evil.example/y.png" 1x); }',
      'h2 { background-image: image-set(url("https://evil.example/z.png") 1x); }',
    ].join("\n");
    const html = await buildExportHtml("<p>Safe</p>", css, "ImageSet");

    expect(html).not.toContain("https://evil.example");
    expect(html).not.toContain("evil.example/x.png");
    expect(html).not.toContain("evil.example/y.png");
  });

  it("strips nested image-set bodies and image() string URLs", async () => {
    const css = [
      'p { background-image: image-set(linear-gradient(rgb(0,0,0), rgb(1,1,1)) 1x, "https://evil.example/nested.png" 2x); }',
      'h1 { background-image: -webkit-image-set("https://evil.example/webkit-nested.png" 1x, linear-gradient(rgb(0,0,0), rgb(1,1,1)) 2x); }',
      'h2 { background-image: image-set("https://evil.example/paren).png" 1x); }',
      'h3 { background-image: image("https://evil.example/image-fn.png"); }',
    ].join("\n");
    const html = await buildExportHtml("<p>Safe</p>", css, "NestedImageSet");

    expect(html).not.toContain("https://evil.example");
    expect(html).not.toContain("evil.example/nested.png");
    expect(html).not.toContain("evil.example/webkit-nested.png");
    expect(html).not.toContain("evil.example/paren).png");
    expect(html).not.toContain("evil.example/image-fn.png");
  });

  it("strips image-set URLs after repeated comments between the name and (", async () => {
    const css =
      "p { background-image: image-set" +
      "/*gap*/".repeat(200000) +
      '("https://evil.example/comment-gap.png" 1x); }';
    const html = await buildExportHtml("<p>Safe</p>", css, "CommentGap");

    expect(html).not.toContain("https://evil.example");
    expect(html).not.toContain("evil.example/comment-gap.png");
  });

  it.each([
    ["url with one comment", "p{background:url/**/(https://evil.example/a)}"],
    [
      "url with two comments and quotes",
      "p{background:url/*a*//*b*/('https://evil.example/a')}",
    ],
    [
      "url with spaced comments",
      "p{background:url/*a*/ /*b*/(https://evil.example/a)}",
    ],
    ["escaped url with a comment", "p{background:\\75 rl/**/(https://evil.example/a)}"],
    ["split import", "@/**/import 'https://evil.example/a';"],
    ["import with a commented url", "@import/**/url(https://evil.example/a);"],
    ["escaped import with a comment", "@\\69 mport/**/'https://evil.example/a';"],
    ["image-set with a comment", "p{background:image-set/**/('https://evil.example/a' 1x)}"],
    [
      "-webkit-image-set with a comment",
      "p{background:-webkit-image-set/**/('https://evil.example/a' 1x)}",
    ],
    ["unclosed comment", "p{color:red} /* url(https://evil.example/a)"],
    ["unclosed url", "p{background:url(https://evil.example/a"],
    ["unclosed quoted url", 'p{background:url("https://evil.example/a"'],
    [
      "string that ends at a newline",
      'p{content:"\n;background:image-set("https://evil.example/a" 1x)}',
    ],
    [
      "string that ends at a form feed",
      'p{content:"\f;background:image-set("https://evil.example/a" 1x)}',
    ],
    [
      "parenthesis inside a quoted url",
      "p{background:url(\"a)\" \";}p{background:image-set('https://evil.example/a' 1x)}\"",
    ],
    [
      "quote inside an unquoted url",
      "p{background:url(a\"b)/*x*/;background:image-set/**/('https://evil.example/a' 1x)}",
    ],
    [
      "escaped comment closer inside a comment",
      "/* \\2a\\2f */p{background:url(https://evil.example/a)}/* \\2a\\2f */",
    ],
    [
      "comment that a line continuation creates",
      "p{color:red}/\\\n* \" */p{background:image-set(\"https://evil.example/a\" 1x)}",
    ],
    [
      "backslash before a comment closer",
      "/* \\*/p{background:url(https://evil.example/a)}/* */",
    ],
    ["backslash-escaped @import", "\\@import \"https://evil.example/a\";"],
    ["hex-escaped @import", "\\40import url(\"https://evil.example/b\");"],
    ["escaped url opening paren", "p{background:url\\28https://evil.example/c\\29}"],
    ["escaped url name and paren", "p{background:\\75rl\\28https://evil.example/d\\29}"],
    ["escaped image-set paren", "p{background:image-set\\28\"https://evil.example/e\" 1x\\29}"],
    [
      "escaped -webkit-image-set paren",
      "p{background:-webkit-image-set\\28\"https://evil.example/f\" 1x\\29}",
    ],
    ["escaped image paren", "p{background:image\\28\"https://evil.example/g\"\\29}"],
    [
      "escaped @import with escaped space",
      "\\40\\20import \"https://evil.example/h\";",
    ],
    [
      "escaped url paren with escaped space",
      "p{background:url\\20\\28\"https://evil.example/i\"\\29}",
    ],
    ["@import with escaped space", "@\\20import \"https://evil.example/j\";"],
    [
      "@import with escaped url paren and semicolon",
      "@import url\\28 a;b\\29;p{color:navy}",
    ],
    [
      "url with escaped quotes wrapping closing paren",
      "p{background:url\\28 \\22)\\22 https://evil.example/a\\29}",
    ],
    [
      "uppercase and leading-zero hex escapes",
      "\\000040IMPORT url\\000028https://evil.example/k\\29;",
    ],
    [
      "unclosed escaped url at EOF",
      "p{background:url\\28https://evil.example/eof",
    ],
    [
      "src function double quotes",
      'p{background:src("https://evil.example/src-dq.png")}',
    ],
    [
      "src function without space after colon",
      'p{background:src("https://evil.example/src-tight.png")}',
    ],
    [
      "src function single quotes",
      "p{background:src('https://evil.example/src-sq.png')}",
    ],
    [
      "uppercase SRC function",
      'p{background:SRC("https://evil.example/src-upper.png")}',
    ],
    [
      "hex-escaped src name",
      'p{background:\\73 rc("https://evil.example/src-hex.png")}',
    ],
    [
      "src with a comment",
      'p{background:src/**/("https://evil.example/src-comment.png")}',
    ],
    [
      "escaped src opening paren",
      'p{background:src\\28"https://evil.example/src-esc.png"\\29}',
    ],
    [
      "escaped src paren with escaped space",
      'p{background:src\\20\\28"https://evil.example/src-esc-space.png"\\29}',
    ],
    [
      "fully hex-escaped src call",
      'p{background:\\73\\72\\63\\28\\22https://evil.example/src-all-esc.png\\22\\29}',
    ],
    [
      "src with escaped quotes wrapping closing paren",
      'p{background:src\\28 \\22)\\22 https://evil.example/src-qp.png\\29}',
    ],
    ["unclosed src at EOF", 'p{background:src("https://evil.example/src-eof'],
    [
      "unclosed escaped src at EOF",
      'p{background:src\\28"https://evil.example/src-esc-eof',
    ],
    [
      "@font-face src property using src() function",
      '@font-face{font-family:X;src:src("https://evil.example/font.woff2")}',
    ],
    [
      "@import with escaped src paren and semicolon",
      '@import src\\28 \\22 https://evil.example/a;b\\22 \\29;p{color:navy}',
    ],
  ])("removes the remote target: %s", async (_name, css) => {
    expect(await exportedCss(css)).not.toContain("evil.example");
    expect(await printedCss(css)).not.toContain("evil.example");
  });

  it("keeps an escaped backslash escaped so the browser cannot decode it again", async () => {
    expect(
      await exportedCss("p{background:\\\\75 rl(https://evil.example/a)}")
    ).toBe("p{background:\\5c 75 rl(https://evil.example/a)}");
    expect(
      await exportedCss('p{background:\\\\73 rc("https://evil.example/a")}')
    ).toBe('p{background:\\5c 73 rc("https://evil.example/a")}');
    expect(await exportedCss("@\\\\69mport 'https://evil.example/a';")).toBe(
      "@\\5c 69mport 'https://evil.example/a';"
    );
  });

  it("does not join the text around a removed comment or import into a new token", async () => {
    expect(await exportedCss("p{background:u/**/rl(x)}")).toBe(
      "p{background:u rl(x)}"
    );
    expect(await exportedCss("u@import 'x';rl(x)")).toBe("u rl(x)");
    expect(await exportedCss("p{color:red}//**/* tail")).toBe(
      "p{color:red}/ * tail"
    );
    expect(await exportedCss("</st/**/yle><script>1</script>")).toBe(
      "\\3c /st yle>\\3c script>1\\3c /script>"
    );
  });

  it("keeps CSS that follows a comment with an escaped or backslashed closer", async () => {
    expect(await exportedCss("/* \\2a\\2f */p{color:navy}")).toBe("p{color:navy}");
    expect(await exportedCss("/* \\*/p{color:navy}/* */")).toBe("p{color:navy}");
    expect(await exportedCss("p{color:navy}/* tail")).toBe("p{color:navy}");
  });

  it("ends an import at its own semicolon, not at one inside its URL", async () => {
    expect(
      await exportedCss(
        "@import url('https://evil.example/css?wght@400;700');p{color:navy}"
      )
    ).toBe(" p{color:navy}");
    expect(
      await exportedCss("@import url(https://evil.example/a;b);p{color:navy}")
    ).toBe(" p{color:navy}");
    expect(
      await exportedCss(
        '@import src\\28 \\22 https://evil.example/a;b\\22 \\29;p{color:navy}'
      )
    ).toBe(" p{color:navy}");
  });

  it.each([
    ["comment markers in a string", 'p::before{content:"/* keep */"}'],
    ["url and import text in a string", 'p::before{content:"url(x) @import y";color:red}'],
    [
      "src text and escape in a string",
      'p::before{content:"src(\'x\') src\\28 y\\29 ";color:red}',
    ],
    ["custom identifier ending in src", 'p{background:my-src("x")}'],
    ["underscore identifier ending in src", 'p{background:data_src("x")}'],
    [
      "@font-face src descriptor",
      '@font-face{font-family:Demo;src:url() format("woff2")}',
    ],
    [
      "@font-face src local()",
      '@font-face{font-family:Demo;src:local("Georgia")}',
    ],
    ["quote and newline escapes", 'p::before{content:"\\22 hi\\27 \\a \\5c "}'],
    [
      "unicode bullet inside quoted string",
      'p::before{content:"\\22 hi\\27 \\a \\5c \\2022 "}',
    ],
    ["all shipped themes", EXPORT_THEMES.map((theme) => theme.css).join("\n")],
  ])("leaves valid CSS unchanged: %s", async (_name, css) => {
    expect(await exportedCss(css)).toBe(css);
  });

  it("writes a delimiter after every escape it keeps", async () => {
    expect(await exportedCss('p::before{content:"\\"a\\\'b\\\\c\\A d\\000022e"}')).toBe(
      'p::before{content:"\\22 a\\27 b\\5c c\\a d\\22 e"}'
    );
  });

  it("removes comments without changing selectors, values, or media queries", async () => {
    expect(await exportedCss(".a/**/.b{margin:1px/**/2px}")).toBe(
      ".a.b{margin:1px 2px}"
    );
    expect(await exportedCss("@media screen and/**/(min-width:1px){}")).toBe(
      "@media screen and (min-width:1px){}"
    );
  });

  it("neutralizes active HTML and unsafe URLs in exported body content", async () => {
    const malicious = [
      "<h1>Safe heading</h1>",
      '<p style="color: navy; position: fixed; background-image: url(https://evil.example/bg.png)" onclick="alert(1)">Safe <strong>bold</strong> <a href="https://example.com/docs">safe link</a> <a href="javascript:alert(1)">bad link</a> <a href="vbscript:msgbox(1)">vb link</a> <a href="java&#10;script:alert(2)">split link</a></p>',
      "<script>window.__exportPwned = true</script>",
      "<style>.x { color: red; }</style></style><script>window.__exportPwned = true</script>",
      '<iframe src="https://evil.example/frame" srcdoc="<script>alert(1)</script>"></iframe>',
      '<object data="https://evil.example/object"></object><embed src="https://evil.example/embed">',
      '<link rel="stylesheet" href="https://evil.example/x.css"><meta http-equiv="refresh" content="0;url=https://evil.example"><base href="https://evil.example/">',
      '<form action="https://evil.example/submit"><input type="text" name="q"><button type="submit">Send</button></form>',
      '<img src="https://evil.example/pixel.png" alt="remote" onerror="window.__exportPwned = true">',
      '<p><img src="x" alt="relative" onerror="window.__exportPwned = true"></p>',
      '<p><img src="data:image/png;base64,AA" alt="local" onerror="window.__exportPwned = true"></p>',
      '<svg onload="window.__exportPwned = true"><script>alert(1)</script><foreignObject><img src="https://evil.example/nested.png" onerror="window.__exportPwned = true"></foreignObject><a xlink:href="javascript:alert(3)">svg link</a><path d="M0 0"></path></svg>',
      "<p>Tail text</p>",
    ].join("");

    const html = await buildExportHtml(
      malicious,
      getThemeById("minimal").css,
      "Safe"
    );
    const parsed = new DOMParser().parseFromString(html, "text/html");
    const main = parsed.querySelector("main.lex-export");

    expect(main).toBeTruthy();
    expect(main.querySelector("script")).toBeNull();
    expect(main.querySelector("style")).toBeNull();
    expect(main.querySelector("iframe")).toBeNull();
    expect(main.querySelector("object")).toBeNull();
    expect(main.querySelector("embed")).toBeNull();
    expect(main.querySelector("link")).toBeNull();
    expect(main.querySelector("meta")).toBeNull();
    expect(main.querySelector("base")).toBeNull();
    expect(main.querySelector("form")).toBeNull();
    expect(main.querySelector("button")).toBeNull();
    expect(main.querySelector('input[type="text"]')).toBeNull();
    expect(main.querySelectorAll("[onerror], [onclick], [onload]")).toHaveLength(0);
    expect(main.querySelectorAll("svg script, svg foreignObject")).toHaveLength(0);
    expect(main.querySelector('a[href^="javascript:"]')).toBeNull();
    expect(html).not.toContain("xlink:href");
    expect(html).not.toContain("javascript:alert(3)");
    expect(main.querySelector("svg path").getAttribute("d")).toBe("M0 0");
    expect(main.querySelector('a[href^="vbscript:"]')).toBeNull();
    expect(main.querySelectorAll("a")).toHaveLength(1);
    const safeLink = main.querySelector('a[href="https://example.com/docs"]');
    expect(safeLink).toBeTruthy();
    expect(safeLink.textContent).toBe("safe link");
    expect(safeLink.getAttribute("target")).toBe("_blank");
    expect(safeLink.getAttribute("rel")).toBe("noopener noreferrer");
    const imgs = Array.from(main.querySelectorAll("img"));
    expect(imgs.map((img) => img.getAttribute("src")).sort()).toEqual([
      "data:image/png;base64,AA",
      "x",
    ]);
    const styledParagraph = Array.from(main.querySelectorAll("p")).find(
      (p) => p.textContent.includes("Safe")
    );
    expect(styledParagraph.getAttribute("style")).toContain("color");
    expect(styledParagraph.getAttribute("style")).not.toContain("url");
    expect(styledParagraph.getAttribute("style")).not.toContain("position");
    expect(main.textContent).toContain("bad link");
    expect(main.textContent).toContain("vb link");
    expect(main.textContent).toContain("split link");
    expect(main.textContent).toContain("Tail text");
    expect(html).not.toContain("__exportPwned");
    expect(html).not.toContain("srcdoc");
    expect(html).not.toContain("javascript:");
    expect(html).not.toContain("evil.example");
  });

  it("strips src() and image-set() from inline style attributes", async () => {
    const html = await buildExportHtml(
      '<p style="color: src(\'https://evil.example/a\'); border-color: image-set(\'https://evil.example/b\' 1x); font-weight: 700">Safe</p>',
      ""
    );
    expect(html).not.toContain("evil.example");
    expect(html).not.toContain("src(");
    expect(html).not.toContain("image-set(");
    expect(html).toContain("font-weight: 700");
  });

  it("drops ambiguous and remote image URLs while keeping local paths", async () => {
    const content = [
      "<p>",
      '<img src="//evil.example/a.png" alt="a">',
      '<img src="/\\evil.example/b.png" alt="b">',
      '<img src="\\\\evil.example/c.png" alt="c">',
      '<img src="https:evil.example/d.png" alt="d">',
      '<img src="data:image/svg+xml;base64,AA" alt="e">',
      '<img src="/local.png" alt="local">',
      "</p>",
    ].join("");

    const html = await buildExportHtml(content, "");
    const parsed = new DOMParser().parseFromString(html, "text/html");
    const imgs = Array.from(parsed.querySelectorAll("main.lex-export img"));

    expect(imgs.map((img) => img.getAttribute("src"))).toEqual(["/local.png"]);
  });

  it("preserves rich text, tables, task lists, code, math, links, and local images", async () => {
    const content = [
      "<h1>Heading</h1>",
      '<p style="text-indent: 2em; text-align: center"><strong>Bold</strong> <em>Italic</em> <u>Under</u> <s>Strike</s> <mark>Highlight</mark> <code>inline()</code> <a href="mailto:docs@example.com">mail</a></p>',
      '<table><thead><tr><th colspan="2">Metric</th></tr></thead><tbody><tr><td>Alpha</td><td>1</td></tr></tbody></table>',
      '<ul data-type="taskList"><li data-type="taskItem" data-checked="true"><label><input type="checkbox" checked="checked"><span></span></label><div><p>Done</p></div></li><li data-type="taskItem" data-checked="false"><label><input type="checkbox"><span></span></label><div><p>Todo</p></div></li></ul>',
      '<pre><code class="language-js">const x = 1 &lt; 2;</code></pre>',
      "<blockquote><p>Quoted</p></blockquote>",
      '<div data-type="block-math" data-latex="a^2 + b^2 = c^2"></div>',
      '<p>Inline <span data-type="inline-math" data-latex="E = mc^2"></span></p>',
      '<p><span class="katex"><span class="katex-mathml"><math xmlns="http://www.w3.org/1998/Math/MathML"><semantics><mrow><mfrac><mi mathvariant="double-struck">R</mi><mi>x</mi></mfrac><msqrt><mi>x</mi></msqrt></mrow><annotation encoding="application/x-tex">frac</annotation></semantics></math></span><span class="katex-html" aria-hidden="true"><span class="sqrt mord" style="position: relative; top: 0em;"><svg xmlns="http://www.w3.org/2000/svg" width="400em" height="1.08em" viewBox="0 0 400000 1080" preserveAspectRatio="xMinYMin slice"><path d="M95,702c-2.7,0,-7.17,-2.7"></path></svg></span></span></span></p>',
      '<ol start="3"><li><p>Third</p></li></ol>',
      '<p><img src="data:image/png;base64,AA" alt="Chart"></p>',
    ].join("");

    const html = await buildExportHtml(
      content,
      getThemeById("academic").css,
      "Rich Doc"
    );
    const parsed = new DOMParser().parseFromString(html, "text/html");
    const main = parsed.querySelector("main.lex-export");

    expect(main.querySelector("h1").textContent).toBe("Heading");
    expect(main.querySelector("p[style]").getAttribute("style")).toContain(
      "text-indent: 2em"
    );
    expect(main.querySelector("p[style]").getAttribute("style")).toContain(
      "text-align: center"
    );
    expect(main.querySelector("strong").textContent).toBe("Bold");
    expect(main.querySelector("em").textContent).toBe("Italic");
    expect(main.querySelector("u").textContent).toBe("Under");
    expect(main.querySelector("s").textContent).toBe("Strike");
    expect(main.querySelector("mark").textContent).toBe("Highlight");
    expect(main.querySelector("code").textContent).toBe("inline()");
    expect(
      main.querySelector('a[href="mailto:docs@example.com"]').textContent
    ).toBe("mail");
    expect(main.querySelector("table th").textContent).toBe("Metric");
    expect(main.querySelector("table th").getAttribute("colspan")).toBe("2");
    expect(main.querySelector("table td").textContent).toBe("Alpha");
    expect(main.querySelector('ul[data-type="taskList"]')).toBeTruthy();
    const items = main.querySelectorAll('li[data-type="taskItem"]');
    expect(items).toHaveLength(2);
    expect(items[0].getAttribute("data-checked")).toBe("true");
    expect(
      items[0].querySelector('input[type="checkbox"]').hasAttribute("checked")
    ).toBe(true);
    expect(
      items[1].querySelector('input[type="checkbox"]').hasAttribute("checked")
    ).toBe(false);
    expect(main.querySelector("pre code").getAttribute("class")).toBe(
      "language-js"
    );
    expect(main.querySelector("pre code").textContent).toBe("const x = 1 < 2;");
    expect(main.querySelector("blockquote p").textContent).toBe("Quoted");
    expect(
      main.querySelector('[data-type="block-math"]').getAttribute("data-latex")
    ).toBe("a^2 + b^2 = c^2");
    expect(
      main.querySelector('[data-type="inline-math"]').getAttribute("data-latex")
    ).toBe("E = mc^2");
    expect(main.querySelector("span.katex")).toBeTruthy();
    const fraction = main.querySelector("math mfrac mi");
    expect(fraction.textContent).toBe("R");
    expect(fraction.getAttribute("mathvariant")).toBe("double-struck");
    expect(main.querySelector("math msqrt mi").textContent).toBe("x");
    expect(
      main.querySelector('annotation[encoding="application/x-tex"]').textContent
    ).toBe("frac");
    const svg = main.querySelector("svg");
    expect(svg).toBeTruthy();
    expect(svg.getAttribute("viewBox")).toBe("0 0 400000 1080");
    expect(svg.getAttribute("preserveAspectRatio")).toBe("xMinYMin slice");
    expect(main.querySelector("svg path").getAttribute("d")).toBe(
      "M95,702c-2.7,0,-7.17,-2.7"
    );
    expect(main.querySelector("span.sqrt").getAttribute("style")).toContain(
      "position: relative"
    );
    expect(main.querySelector("ol").getAttribute("start")).toBe("3");
    const img = main.querySelector("img");
    expect(img.getAttribute("src")).toBe("data:image/png;base64,AA");
    expect(img.getAttribute("alt")).toBe("Chart");
  });
});

describe("printExportHtml", () => {
  it("uses the Windows native PDF command in the Tauri runtime", async () => {
    const invoke = vi.fn().mockResolvedValue(undefined);
    const originalInternals = window.__TAURI_INTERNALS__;
    const hadOwnInternals = Object.prototype.hasOwnProperty.call(
      window,
      "__TAURI_INTERNALS__"
    );
    const originalUserAgent = window.navigator.userAgent;

    Object.defineProperty(window, "__TAURI_INTERNALS__", {
      configurable: true,
      value: { invoke },
    });
    Object.defineProperty(window.navigator, "userAgent", {
      configurable: true,
      value: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
    });

    try {
      await printExportHtml(
        "<!doctype html><html><body><main>Selectable text</main></body></html>"
      );
      expect(invoke).toHaveBeenCalled();
      expect(invoke.mock.calls[0][0]).toBe("native_pdf_export");
      expect(invoke.mock.calls[0][1]).toEqual(
        expect.objectContaining({
          html: expect.stringContaining("Selectable text"),
        })
      );
    } finally {
      if (hadOwnInternals) {
        Object.defineProperty(window, "__TAURI_INTERNALS__", {
          configurable: true,
          value: originalInternals,
        });
      } else {
        delete window.__TAURI_INTERNALS__;
      }
      Object.defineProperty(window.navigator, "userAgent", {
        configurable: true,
        value: originalUserAgent,
      });
    }
  });

  it("prints the isolated document and removes its frame after printing", async () => {
    const printPromise = printExportHtml(
      "<!doctype html><html><body><main>Selectable text</main></body></html>"
    );
    const frame = document.querySelector(
      'iframe[title="Lexicon print document"]'
    );
    expect(frame).toBeTruthy();
    expect(frame.contentDocument.body.textContent).toContain("Selectable text");

    const printWindow = frame.contentWindow;
    const print = vi.fn(() => {
      printWindow.dispatchEvent(new Event("afterprint"));
    });
    printWindow.print = print;

    await printPromise;
    expect(print).toHaveBeenCalledTimes(1);
    expect(
      document.querySelector('iframe[title="Lexicon print document"]')
    ).toBeNull();
  });

  it("waits for images before starting the print operation", async () => {
    const printPromise = printExportHtml(
      '<!doctype html><html><body><img src="document-image.png"></body></html>'
    );
    const frame = document.querySelector(
      'iframe[title="Lexicon print document"]'
    );
    const image = frame.contentDocument.querySelector("img");
    Object.defineProperty(image, "complete", {
      configurable: true,
      value: false,
    });
    const originalAddEventListener = image.addEventListener.bind(image);
    let resolveImageListener;
    const imageListenerReady = new Promise((resolve) => {
      resolveImageListener = resolve;
    });
    vi.spyOn(image, "addEventListener").mockImplementation(
      (type, listener, options) => {
        originalAddEventListener(type, listener, options);
        if (type === "load") resolveImageListener();
      }
    );

    const printWindow = frame.contentWindow;
    const print = vi.fn(() => {
      printWindow.dispatchEvent(new Event("afterprint"));
    });
    printWindow.print = print;

    await imageListenerReady;
    expect(print).not.toHaveBeenCalled();

    image.dispatchEvent(new Event("load"));
    await printPromise;
    expect(print).toHaveBeenCalledTimes(1);
  });

  it("renders serialized math before starting the print operation", async () => {
    const printPromise = printExportHtml(
      '<!doctype html><html><body><p><span data-type="inline-math" data-latex="E = mc^2"></span></p><div data-type="block-math" data-latex="a^2 + b^2 = c^2"></div></body></html>'
    );
    const frame = document.querySelector(
      'iframe[title="Lexicon print document"]'
    );
    const printWindow = frame.contentWindow;
    let printedHtml = "";
    const print = vi.fn(() => {
      printedHtml = frame.contentDocument.body.innerHTML;
      printWindow.dispatchEvent(new Event("afterprint"));
    });
    printWindow.print = print;

    await printPromise;
    expect(print).toHaveBeenCalledTimes(1);
    expect(printedHtml).toContain('data-latex="E = mc^2"');
    expect(printedHtml).toContain("katex");
  });

  it("injects customCss via a style node without creating script elements in iframe", async () => {
    const customCss = ".ProseMirror > p { color: navy; } </style><script>window.__xss=1</script>";
    const printPromise = printExportHtml(
      "<!doctype html><html><head></head><body><p>Doc</p></body></html>",
      { customCss }
    );
    const frame = document.querySelector(
      'iframe[title="Lexicon print document"]'
    );
    expect(frame.contentDocument.querySelector("script")).toBeNull();
    const styles = Array.from(frame.contentDocument.querySelectorAll("style"));
    expect(styles.some((el) => el.textContent.includes(".ProseMirror > p { color: navy; }"))).toBe(true);

    const printWindow = frame.contentWindow;
    printWindow.print = vi.fn(() => {
      printWindow.dispatchEvent(new Event("afterprint"));
    });
    await printPromise;
  });

  it("strips @import and external url() from print customCss", async () => {
    const customCss =
      '@import url("https://evil.example/print.css"); .ProseMirror { background: url(https://evil.example/bg.png); } h1 { background-image: image-set(linear-gradient(rgb(0,0,0), rgb(1,1,1)) 1x, "https://evil.example/print-nested.png" 2x); }';
    const printPromise = printExportHtml(
      "<!doctype html><html><head></head><body><p>Doc</p></body></html>",
      { customCss }
    );
    const frame = document.querySelector(
      'iframe[title="Lexicon print document"]'
    );
    const styles = Array.from(frame.contentDocument.querySelectorAll("style"))
      .map((el) => el.textContent)
      .join("\n");
    expect(styles).not.toMatch(/@import/i);
    expect(styles).not.toContain("https://evil.example");

    const printWindow = frame.contentWindow;
    printWindow.print = vi.fn(() => {
      printWindow.dispatchEvent(new Event("afterprint"));
    });
    await printPromise;
  });

  it("neutralizes style breakouts in Windows native PDF customCss", async () => {
    const invoke = vi.fn().mockResolvedValue(undefined);
    const originalInternals = window.__TAURI_INTERNALS__;
    const hadOwnInternals = Object.prototype.hasOwnProperty.call(
      window,
      "__TAURI_INTERNALS__"
    );
    const originalUserAgent = window.navigator.userAgent;

    Object.defineProperty(window, "__TAURI_INTERNALS__", {
      configurable: true,
      value: { invoke },
    });
    Object.defineProperty(window.navigator, "userAgent", {
      configurable: true,
      value: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
    });

    try {
      await printExportHtml(
        "<!doctype html><html><head></head><body><main>PDF</main></body></html>",
        { customCss: ".ProseMirror > p { color: navy; } </style><script>alert(1)</script>" }
      );
      const [{ html }] = [invoke.mock.calls[0][1]];
      expect(html).toContain(".ProseMirror > p { color: navy; }");
      expect(html).not.toContain("<script>");
      const parsed = new DOMParser().parseFromString(html, "text/html");
      expect(parsed.querySelector("script")).toBeNull();
    } finally {
      if (hadOwnInternals) {
        Object.defineProperty(window, "__TAURI_INTERNALS__", {
          configurable: true,
          value: originalInternals,
        });
      } else {
        delete window.__TAURI_INTERNALS__;
      }
      Object.defineProperty(window.navigator, "userAgent", {
        configurable: true,
        value: originalUserAgent,
      });
    }
  });
});

describe("print math limits", () => {
  beforeEach(() => {
    katex.renderToString.mockClear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function mathHtml(latex) {
    const doc = document.implementation.createHTMLDocument("Math");
    for (const [tag, type] of [["span", "inline-math"], ["div", "block-math"]]) {
      const node = doc.createElement(tag);
      node.setAttribute("data-type", type);
      node.setAttribute("data-latex", latex);
      doc.body.append(node);
    }
    return doc.documentElement.outerHTML;
  }

  async function printInFrame(html) {
    const printPromise = printExportHtml(html);
    const frame = document.querySelector('iframe[title="Lexicon print document"]');
    const printWindow = frame.contentWindow;
    let printed = "";
    printWindow.print = () => {
      printed = frame.contentDocument.documentElement.outerHTML;
      printWindow.dispatchEvent(new Event("afterprint"));
    };
    await printPromise;
    return printed;
  }

  async function printWithWindowsPdf(html) {
    const invoke = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("__TAURI_INTERNALS__", { invoke });
    const userAgent = vi
      .spyOn(window.navigator, "userAgent", "get")
      .mockReturnValue("Mozilla/5.0 (Windows NT 10.0; Win64; x64)");
    try {
      await printExportHtml(html);
    } finally {
      userAgent.mockRestore();
    }
    return invoke.mock.calls[0][1].html;
  }

  describe.each([
    ["print frame", printInFrame],
    ["Windows PDF", printWithWindowsPdf],
  ])("%s", (_name, print) => {
    it("limits the size and macro expansion of each formula", async () => {
      const printed = await print(mathHtml("\\rule{500em}{500em}"));

      expect(katex.renderToString.mock.calls).toEqual(
        [false, true].map((displayMode) => [
          "\\rule{500em}{500em}",
          expect.objectContaining({
            displayMode,
            throwOnError: false,
            maxSize: 20,
            maxExpand: 500,
          }),
        ])
      );
      const doc = new DOMParser().parseFromString(printed, "text/html");
      const styles = Array.from(doc.querySelectorAll("[style]"), (el) =>
        el.getAttribute("style")
      ).join(";");
      expect(styles).toContain("20em");
      expect(styles).not.toContain("500em");
    });

    it("renders a formula at the length limit", async () => {
      await print(mathHtml("x".repeat(MAX_LATEX_LENGTH)));
      expect(katex.renderToString).toHaveBeenCalledTimes(2);
    });

    it("shows a longer formula as text without a KaTeX call", async () => {
      const latex = "<img src=x onerror=alert(1)>".padEnd(MAX_LATEX_LENGTH + 1, "x");
      const printed = await print(mathHtml(latex));

      expect(katex.renderToString).not.toHaveBeenCalled();
      const doc = new DOMParser().parseFromString(printed, "text/html");
      expect(doc.querySelector("img")).toBeNull();
      const nodes = Array.from(doc.querySelectorAll("[data-latex]"));
      expect(nodes.map((node) => node.textContent)).toEqual([latex, latex]);
    });
  });
});
