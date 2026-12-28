// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import React from "react";
import { createRoot } from "react-dom/client";
import { act } from "react";
import TurndownService from "turndown";
import ImportExportMenu, {
  MAX_MARKDOWN_DEPTH,
  MAX_MARKDOWN_HTML_CHARS,
  MAX_MARKDOWN_NODES,
  exportHtmlToMarkdown,
} from "../ImportExportMenu.jsx";
import { downloadBlob } from "../download.js";
import { printExportHtml } from "../exportThemes.js";

vi.mock("../download.js", () => ({
  downloadBlob: vi.fn(),
}));

vi.mock("../exportThemes.js", async () => {
  const actual = await vi.importActual("../exportThemes.js");
  return {
    ...actual,
    printExportHtml: vi.fn().mockResolvedValue(undefined),
  };
});

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const EDITOR_HTML = "<h1>Chapter</h1><p>Body text.</p>";

function makeEditor() {
  return {
    getHTML: () => EDITOR_HTML,
    commands: {
      setContent: vi.fn(),
    },
  };
}

let container;
let root;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
  vi.clearAllMocks();
});

async function renderMenu(props = {}) {
  const editor = makeEditor();
  const onOpenTemplates = vi.fn();
  const onRequestConfirm = vi.fn();
  await act(async () => {
    root.render(
      <ImportExportMenu
        editor={editor}
        onRequestConfirm={onRequestConfirm}
        onOpenTemplates={onOpenTemplates}
        grammarMatches={[]}
        {...props}
      />
    );
  });
  return { editor, onOpenTemplates, onRequestConfirm };
}

async function openMenu() {
  await act(async () => {
    document
      .querySelector('button[aria-label="Import / Export"]')
      .dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

function menuItems() {
  return Array.from(
    document.querySelectorAll(
      'div[class*="shadow-lg"] button'
    )
  ).map((btn) => btn.textContent.trim());
}

function sectionLabels() {
  return Array.from(
    document.querySelectorAll('div[class*="shadow-lg"] p')
  ).map((p) => p.textContent.trim());
}

describe("ImportExportMenu — C46.5 structured dropdown", () => {
  it("groups items into Quick Export / Rich Export / Templates sections", async () => {
    await renderMenu();
    await openMenu();
    expect(sectionLabels()).toEqual([
      "Quick Export",
      "Rich Export",
      "Templates",
    ]);
    expect(menuItems()).toEqual([
      "Import File…",
      "Export as HTML",
      "Export as Plain Text",
      "Export as Markdown",
      "Export as Styled HTML…",
      "Export as PDF…",
      "Export as EPUB…",
      "Export as DOCX…",
      "Template Gallery…",
    ]);
  });

  it("quick-export HTML downloads editor HTML directly", async () => {
    await renderMenu();
    await openMenu();
    await act(async () => {
      Array.from(document.querySelectorAll("button"))
        .find((b) => b.textContent.trim() === "Export as HTML")
        .click();
    });
    expect(downloadBlob).toHaveBeenCalledWith(
      EDITOR_HTML,
      "document.html",
      "text/html"
    );
  });

  async function quickExportHtml(html) {
    await renderMenu({
      editor: { getHTML: () => html, commands: { setContent: vi.fn() } },
    });
    await openMenu();
    await act(async () => {
      Array.from(document.querySelectorAll("button"))
        .find((b) => b.textContent.trim() === "Export as HTML")
        .click();
    });
    expect(downloadBlob).toHaveBeenCalledTimes(1);
    const [content, fileName, type] = downloadBlob.mock.calls[0];
    expect([fileName, type]).toEqual(["document.html", "text/html"]);
    return content;
  }

  it("quick-export HTML removes active content and remote images but keeps their text", async () => {
    const content = await quickExportHtml(
      [
        '<p onclick="alert(1)">Before<script>alert(2)</script></p>',
        '<img src="https://evil.example/pixel.png" onerror="alert(3)">',
        '<img src="data:image/png;base64,AA" alt="local" onerror="alert(4)">',
        '<p><a href="javascript:alert(5)">js link</a> <a href="java&#10;script:alert(6)">split link</a> <a href="vbscript:x">vb link</a> <a href="data:text/html,x">data link</a></p>',
        '<iframe src="https://evil.example/frame"></iframe>',
      ].join("")
    );
    const { body } = new DOMParser().parseFromString(content, "text/html");

    expect(body.querySelectorAll("script, iframe, a")).toHaveLength(0);
    expect(body.querySelectorAll("[onclick], [onerror]")).toHaveLength(0);
    expect(
      Array.from(body.querySelectorAll("img"), (img) => img.getAttribute("src"))
    ).toEqual(["data:image/png;base64,AA"]);
    expect(content).not.toContain("evil.example");
    expect(content).not.toContain("alert(");
    expect(body.textContent).toBe("Beforejs link split link vb link data link");
  });

  it("quick-export HTML keeps document formatting, math, tables, and safe links", async () => {
    const html = [
      "<h2>Heading</h2>",
      '<p style="text-align: center"><strong>Bold</strong> <mark>mark</mark> <code>a &lt; b</code></p>',
      '<ol start="3" type="a"><li><p>Lettered</p></li></ol>',
      '<ul data-type="taskList"><li data-checked="true" data-type="taskItem"><label><input type="checkbox" checked="checked"><span></span></label><div><p>Done</p></div></li></ul>',
      '<table style="min-width: 75px"><colgroup><col style="width: 50px"><col style="min-width: 25px"></colgroup><tbody><tr><td colspan="1" rowspan="1"><p>Cell</p></td></tr></tbody></table>',
      '<p><span data-latex="E = mc^2" data-type="inline-math"></span></p>',
      '<div data-latex="a^2" data-type="block-math"></div>',
      '<img src="data:image/png;base64,AA" alt="Chart">',
    ].join("");
    const links =
      '<p><a href="https://example.com/docs">web</a> <a href="mailto:docs@example.com">mail</a></p>';
    const content = await quickExportHtml(html + links);

    const expected = new DOMParser().parseFromString(html, "text/html").body;
    const { body } = new DOMParser().parseFromString(content, "text/html");
    const linkParagraph = body.lastElementChild;
    expect(
      Array.from(linkParagraph.querySelectorAll("a"), (a) => a.getAttribute("href"))
    ).toEqual(["https://example.com/docs", "mailto:docs@example.com"]);
    linkParagraph.remove();
    expect(body.isEqualNode(expected)).toBe(true);
  });

  it("quick-export Markdown converts through TurndownService", async () => {
    await renderMenu();
    await openMenu();
    await act(async () => {
      Array.from(document.querySelectorAll("button"))
        .find((b) => b.textContent.trim() === "Export as Markdown")
        .click();
    });
    expect(downloadBlob).toHaveBeenCalledTimes(1);
    const [html] = downloadBlob.mock.calls[0];
    expect(html).toContain("# Chapter");
    expect(html).toContain("Body text.");
    expect(
      document.querySelector('[data-testid="export-toast"]')?.textContent,
    ).toBe("Exported document.md");
  });

  it("opens the PDF options modal for rich export", async () => {
    await renderMenu();
    await openMenu();
    await act(async () => {
      Array.from(document.querySelectorAll("button"))
        .find((b) => b.textContent.trim() === "Export as PDF…")
        .click();
    });
    expect(document.body.textContent).toContain("Export PDF");
    expect(document.body.textContent).toContain("Print Theme");
  });

  it("sends semantic editor HTML to the PDF print helper", async () => {
    await renderMenu();
    await openMenu();
    await act(async () => {
      Array.from(document.querySelectorAll("button"))
        .find((b) => b.textContent.trim() === "Export as PDF…")
        .click();
    });
    await act(async () => {
      Array.from(document.querySelectorAll("button"))
        .find((b) => b.textContent.trim() === "Print / Save as PDF")
        .click();
    });
    await vi.waitFor(() => {
      expect(printExportHtml).toHaveBeenCalledTimes(1);
    });
    expect(printExportHtml.mock.calls[0][0]).toContain(EDITOR_HTML);
  });

  it("opens the EPUB metadata modal for rich export", async () => {
    await renderMenu();
    await openMenu();
    await act(async () => {
      Array.from(document.querySelectorAll("button"))
        .find((b) => b.textContent.trim() === "Export as EPUB…")
        .click();
    });
    expect(document.body.textContent).toContain("Export EPUB");
    expect(document.body.textContent).toContain("Book Title");
  });

  it("opens the DOCX modal pre-filled with the saved tracked-suggestions author", async () => {
    localStorage.setItem("lexicon:docxAuthor", "Test Reviewer");
    await renderMenu();
    await openMenu();
    await act(async () => {
      Array.from(document.querySelectorAll("button"))
        .find((b) => b.textContent.trim() === "Export as DOCX…")
        .click();
    });
    expect(document.body.textContent).toContain("Export DOCX");
    const input = Array.from(document.querySelectorAll("input")).find(
      (el) => el.placeholder === "Lex"
    );
    expect(input).toBeTruthy();
    expect(input.value).toBe("Test Reviewer");
  });

  it("opens the template gallery on Templates section action", async () => {
    const { onOpenTemplates } = await renderMenu();
    await openMenu();
    await act(async () => {
      Array.from(document.querySelectorAll("button"))
        .find((b) => b.textContent.trim() === "Template Gallery…")
        .click();
    });
    expect(onOpenTemplates).toHaveBeenCalledTimes(1);
  });

  it("imports a .txt file through the overwrite confirmation", async () => {
    const { editor, onRequestConfirm } = await renderMenu();
    const file = new File(["Hello\n\nWorld"], "note.txt", {
      type: "text/plain",
    });
    await act(async () => {
      const input = document.querySelector('input[type="file"]');
      Object.defineProperty(input, "files", {
        value: [file],
        configurable: true,
      });
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(onRequestConfirm).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Overwrite Document?" })
    );
    const { onConfirm } = onRequestConfirm.mock.calls[0][0];
    await act(async () => {
      await onConfirm();
    });
    expect(editor.commands.setContent).toHaveBeenCalledTimes(1);
    expect(editor.commands.setContent.mock.calls[0][0]).toContain(
      "<p>Hello</p><p>World</p>"
    );
  });

  it("imports a .md file through Markdown conversion", async () => {
    const { editor, onRequestConfirm } = await renderMenu();
    const file = new File(["# Title\n\nBody"], "note.md", {
      type: "text/markdown",
    });
    await act(async () => {
      const input = document.querySelector('input[type="file"]');
      Object.defineProperty(input, "files", {
        value: [file],
        configurable: true,
      });
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const { onConfirm } = onRequestConfirm.mock.calls[0][0];
    await act(async () => {
      await onConfirm();
    });
    expect(editor.commands.setContent).toHaveBeenCalledTimes(1);
    expect(editor.commands.setContent.mock.calls[0][0]).toContain("<h1>");
  });

  it("keeps the file input accepting html/txt/md/docx", async () => {
    await renderMenu();
    const input = document.querySelector('input[type="file"]');
    expect(input.accept).toBe(".html,.htm,.txt,.md,.markdown,.docx");
  });

  it("keeps custom CSS out of raw PDF print HTML and sanitizes exported HTML", async () => {
    const payload = "</style><script>alert(1)</script>";
    await renderMenu();
    await openMenu();
    await act(async () => {
      Array.from(document.querySelectorAll("button"))
        .find((b) => b.textContent.trim() === "Export as PDF…")
        .click();
    });

    const textarea = document.querySelector("textarea");
    const valueSetter = Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      "value"
    ).set;
    await act(async () => {
      valueSetter.call(textarea, payload);
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });

    await act(async () => {
      Array.from(document.querySelectorAll("button"))
        .find((b) => b.textContent.trim() === "Print / Save as PDF")
        .click();
    });

    await vi.waitFor(() => {
      expect(printExportHtml).toHaveBeenCalledTimes(1);
    });
    expect(printExportHtml.mock.calls[0][0]).not.toContain(payload);
    expect(printExportHtml.mock.calls[0][1]).toEqual({ customCss: payload });
  });
});

describe("ImportExportMenu — Markdown export caps and linear list numbering", () => {
  it("matches default Turndown output for tight, loose, multi-paragraph, start, nested, and mixed lists", () => {
    const baseline = new TurndownService({
      headingStyle: "atx",
      codeBlockStyle: "fenced",
      bulletListMarker: "-",
    });
    const html = [
      "<ol><li>One</li><li>Two</li><li>Three</li></ol>",
      '<ol start="5"><li>Five</li><li>Six</li></ol>',
      "<ol><li><p>First para</p><p>Second para</p></li><li><p>Next item</p></li></ol>",
      "<ol><li>Outer<ol><li>Inner A</li><li>Inner B</li></ol></li><li>Outer 2</li></ol>",
      "<ul><li>Bullet<ol><li>Sub 1</li><li>Sub 2</li></ol></li><li>Bullet 2</li></ul>",
    ].join("");
    expect(exportHtmlToMarkdown(html)).toBe(baseline.turndown(html));
  });

  it("numbers a large ordered list linearly and accurately", () => {
    const count = 5_000;
    const items = Array.from({ length: count }, (_, i) => `<li>Item ${i + 1}</li>`).join("");
    const md = exportHtmlToMarkdown(`<ol>${items}</ol>`);
    expect(md.startsWith("1.  Item 1\n")).toBe(true);
    expect(md).toContain("2500.  Item 2500");
    expect(md.endsWith("5000.  Item 5000")).toBe(true);
  });

  it("rejects HTML exceeding max chars, nodes, or depth with an Export Failed dialog", async () => {
    expect(MAX_MARKDOWN_HTML_CHARS).toBe(5_000_000);
    expect(MAX_MARKDOWN_NODES).toBe(50_000);
    expect(MAX_MARKDOWN_DEPTH).toBe(64);

    const tooLargeHtml = `<p>${"a".repeat(MAX_MARKDOWN_HTML_CHARS + 1)}</p>`;
    expect(() => exportHtmlToMarkdown(tooLargeHtml)).toThrow(/too large/i);

    const tooManyNodesHtml = Array.from(
      { length: MAX_MARKDOWN_NODES + 1 },
      () => "<span></span>",
    ).join("");
    expect(() => exportHtmlToMarkdown(tooManyNodesHtml)).toThrow(/too many elements/i);

    const depth = MAX_MARKDOWN_DEPTH + 1;
    const tooDeepHtml = `${"<div>".repeat(depth)}x${"</div>".repeat(depth)}`;
    expect(() => exportHtmlToMarkdown(tooDeepHtml)).toThrow(/nested too deeply/i);

    const onRequestConfirm = vi.fn();
    await renderMenu({
      editor: {
        getHTML: () => tooDeepHtml,
        commands: { setContent: vi.fn() },
      },
      onRequestConfirm,
    });
    await openMenu();
    await act(async () => {
      Array.from(document.querySelectorAll("button"))
        .find((b) => b.textContent.trim() === "Export as Markdown")
        .click();
    });
    expect(downloadBlob).not.toHaveBeenCalled();
    expect(onRequestConfirm).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Export Failed",
        variant: "danger",
        confirmLabel: "OK",
        onConfirm: null,
      }),
    );
  });

  it("rejects oversized .docx files before reading arrayBuffer or prompting overwrite", async () => {
    const { onRequestConfirm } = await renderMenu();
    const arrayBuffer = vi.fn();
    const oversizedDocx = {
      name: "huge.docx",
      size: 25 * 1024 * 1024 + 1,
      arrayBuffer,
    };
    await act(async () => {
      const input = document.querySelector('input[type="file"]');
      Object.defineProperty(input, "files", {
        value: [oversizedDocx],
        configurable: true,
      });
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(arrayBuffer).not.toHaveBeenCalled();
    expect(onRequestConfirm).toHaveBeenCalledTimes(1);
    expect(onRequestConfirm).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Import Failed",
        variant: "danger",
        confirmLabel: "OK",
        onConfirm: null,
        message: expect.stringContaining("25 MB"),
      }),
    );
  });

  it("rejects oversized text, markdown, html, and fallback files before calling file.text()", async () => {
    const cases = [
      "notes.txt",
      "notes.md",
      "notes.markdown",
      "page.html",
      "page.htm",
      "page.unknown",
    ];
    for (const name of cases) {
      const onRequestConfirm = vi.fn();
      await renderMenu({ onRequestConfirm });
      const text = vi.fn();
      const oversized = {
        name,
        size: 10 * 1024 * 1024 + 1,
        text,
      };
      await act(async () => {
        const input = document.querySelector('input[type="file"]');
        Object.defineProperty(input, "files", {
          value: [oversized],
          configurable: true,
        });
        input.dispatchEvent(new Event("change", { bubbles: true }));
      });
      expect(text, name).not.toHaveBeenCalled();
      expect(onRequestConfirm, name).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "Import Failed",
          variant: "danger",
          confirmLabel: "OK",
          onConfirm: null,
          message: expect.stringContaining("10 MB"),
        }),
      );
    }
  });

  it("rejects deeply nested markdown blockquotes and lists while allowing fenced > lines", async () => {
    const deepQuote = `${"> ".repeat(MAX_MARKDOWN_DEPTH + 6)}deep`;
    const deepList = Array.from(
      { length: MAX_MARKDOWN_DEPTH + 6 },
      (_, i) => `${"  ".repeat(i)}- item ${i}`,
    ).join("\n");

    for (const [name, content] of [
      ["quote.md", deepQuote],
      ["list.markdown", deepList],
    ]) {
      const { editor, onRequestConfirm } = await renderMenu();
      const file = new File([content], name, { type: "text/markdown" });
      await act(async () => {
        const input = document.querySelector('input[type="file"]');
        Object.defineProperty(input, "files", {
          value: [file],
          configurable: true,
        });
        input.dispatchEvent(new Event("change", { bubbles: true }));
      });
      const { onConfirm } = onRequestConfirm.mock.calls[0][0];
      await act(async () => {
        await onConfirm();
      });
      expect(editor.commands.setContent, name).not.toHaveBeenCalled();
      expect(onRequestConfirm.mock.calls.at(-1)[0]).toEqual(
        expect.objectContaining({
          title: "Import Failed",
          variant: "danger",
          confirmLabel: "OK",
          onConfirm: null,
          message: expect.stringMatching(/nested too deeply/i),
        }),
      );
    }

    const fenced = `\`\`\`\n${"> ".repeat(100)}literal\n\`\`\`\n\nParagraph.`;
    const { editor, onRequestConfirm } = await renderMenu();
    const validFile = new File([fenced], "safe.md", { type: "text/markdown" });
    await act(async () => {
      const input = document.querySelector('input[type="file"]');
      Object.defineProperty(input, "files", {
        value: [validFile],
        configurable: true,
      });
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const { onConfirm } = onRequestConfirm.mock.calls[0][0];
    await act(async () => {
      await onConfirm();
    });
    expect(editor.commands.setContent).toHaveBeenCalledTimes(1);
    expect(editor.commands.setContent.mock.calls[0][0]).toContain("Paragraph.");
  });

  it("enforces markdown depth across fence edge cases, empty list items, ordered/alternate markers, and unclosed fences", async () => {
    const importMd = async (name, content) => {
      const { editor, onRequestConfirm } = await renderMenu();
      const file = new File([content], name, { type: "text/markdown" });
      await act(async () => {
        const input = document.querySelector('input[type="file"]');
        Object.defineProperty(input, "files", {
          value: [file],
          configurable: true,
        });
        input.dispatchEvent(new Event("change", { bubbles: true }));
      });
      const { onConfirm } = onRequestConfirm.mock.calls[0][0];
      await act(async () => {
        await onConfirm();
      });
      return { editor, onRequestConfirm };
    };

    const deepQuote = `${"> ".repeat(70)}deep`;
    const emptyBulletList = Array.from(
      { length: 70 },
      (_, i) => `${"  ".repeat(i)}-`,
    ).join("\n");
    const emptyOrderedList = Array.from(
      { length: 70 },
      (_, i) => `${"  ".repeat(i)}1.`,
    ).join("\n");
    const emptyPlusList = Array.from(
      { length: 70 },
      (_, i) => `${"  ".repeat(i)}+`,
    ).join("\n");
    const emptyStarList = Array.from(
      { length: 70 },
      (_, i) => `${"  ".repeat(i)}*`,
    ).join("\n");
    const combined = Array.from(
      { length: 40 },
      (_, i) => `${"> ".repeat(35)}${"  ".repeat(i)}- item ${i}`,
    ).join("\n");

    const rejectedCases = [
      ["backtick-info.md", `\`\`\`a\`\n${deepQuote}`],
      ["tab-fence.md", `\t\`\`\`\n${deepQuote}`],
      ["empty-dash.md", emptyBulletList],
      ["empty-ordered.md", emptyOrderedList],
      ["empty-plus.md", emptyPlusList],
      ["empty-star.md", emptyStarList],
      ["combined.md", combined],
    ];
    for (const [name, content] of rejectedCases) {
      const { editor, onRequestConfirm } = await importMd(name, content);
      expect(editor.commands.setContent, name).not.toHaveBeenCalled();
      expect(onRequestConfirm.mock.calls.at(-1)[0].title, name).toBe("Import Failed");
    }

    const tildeFenced = `~~~\n${deepQuote}\n~~~\n\nSafe tilde.`;
    const tildeRes = await importMd("tilde.md", tildeFenced);
    expect(tildeRes.editor.commands.setContent).toHaveBeenCalledTimes(1);

    const unclosedFence = `\`\`\`\n${deepQuote}\nstill fenced`;
    const unclosedRes = await importMd("unclosed.md", unclosedFence);
    expect(unclosedRes.editor.commands.setContent).toHaveBeenCalledTimes(1);
  });

  it("enforces markdown depth across inline interleaved blockquote and list markers", async () => {
    const importMd = async (name, content) => {
      const { editor, onRequestConfirm } = await renderMenu();
      const file = new File([content], name, { type: "text/markdown" });
      await act(async () => {
        const input = document.querySelector('input[type="file"]');
        Object.defineProperty(input, "files", {
          value: [file],
          configurable: true,
        });
        input.dispatchEvent(new Event("change", { bubbles: true }));
      });
      const { onConfirm } = onRequestConfirm.mock.calls[0][0];
      await act(async () => {
        await onConfirm();
      });
      return { editor, onRequestConfirm };
    };

    const rejectedCases = [
      ["bullet-then-quotes.md", `- ${"> ".repeat(70)}deep`],
      ["ordered-then-quotes.md", `1. ${"> ".repeat(70)}deep`],
      ["inline-bullets.md", `${"- ".repeat(70)}deep`],
      ["alternating-quote-bullet.md", `${"> - ".repeat(35)}deep`],
    ];
    for (const [name, content] of rejectedCases) {
      const { editor, onRequestConfirm } = await importMd(name, content);
      expect(editor.commands.setContent, name).not.toHaveBeenCalled();
      expect(onRequestConfirm.mock.calls.at(-1)[0].title, name).toBe("Import Failed");
    }

    const validCases = [
      ["max-quote.md", `${"> ".repeat(MAX_MARKDOWN_DEPTH)}ok`],
      ["max-bullet.md", `${"- ".repeat(MAX_MARKDOWN_DEPTH)}ok`],
      ["normal-mixed.md", "- item 1\n  - item 2\n\n> quoted line"],
    ];
    for (const [name, content] of validCases) {
      const { editor } = await importMd(name, content);
      expect(editor.commands.setContent, name).toHaveBeenCalledTimes(1);
    }
  });
});
