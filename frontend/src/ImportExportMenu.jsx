import { useEffect, useRef, useState } from "react";
import {
  Export,
  DownloadSimple,
  FileHtml,
  FileText,
  FileMd,
  FilePdf,
  FileDoc,
  Book,
  SquaresFour,
} from "@phosphor-icons/react";
import TurndownService from "turndown";
import { marked } from "marked";
import ExportOptionsModal from "./ExportOptionsModal.jsx";
import EpubMetadataModal from "./EpubMetadataModal.jsx";
import DocxExportModal from "./DocxExportModal.jsx";
import { downloadBlob } from "./download.js";
import { sanitizeExportHtml } from "./exportThemes.js";

export const MAX_MARKDOWN_HTML_CHARS = 5_000_000;
export const MAX_MARKDOWN_NODES = 50_000;
export const MAX_MARKDOWN_DEPTH = 64;
export const MAX_TEXT_IMPORT_BYTES = 10 * 1024 * 1024;
// Kept in sync with docxImport.js without eagerly bundling mammoth.
const MAX_DOCX_COMPRESSED_BYTES = 25 * 1024 * 1024;

function validateMarkdownImportDepth(markdown) {
  const lines = String(markdown ?? "").split(/\r\n?|\n/);
  let activeFence = null;
  const listIndents = [];

  for (const rawLine of lines) {
    const fenceMatch = rawLine.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      const info = fenceMatch[2];
      if (!activeFence) {
        // CommonMark 4.5 forbids backticks in the info string of a backtick fence.
        if (marker[0] !== "`" || !info.includes("`")) {
          activeFence = { char: marker[0], length: marker.length };
          continue;
        }
      } else if (
        marker[0] === activeFence.char &&
        marker.length >= activeFence.length &&
        /^[ \t]*$/.test(info)
      ) {
        activeFence = null;
        continue;
      }
    }
    if (activeFence) continue;

    let pos = 0;
    let col = 0;
    let quoteDepth = 0;
    let sawListMarker = false;
    while (pos < rawLine.length) {
      let wsPos = pos;
      let wsCol = col;
      while (wsPos < rawLine.length) {
        const ch = rawLine[wsPos];
        if (ch === " ") {
          wsCol += 1;
          wsPos += 1;
        } else if (ch === "\t") {
          wsCol += 4 - (wsCol % 4);
          wsPos += 1;
        } else {
          break;
        }
      }
      if (rawLine[wsPos] === ">") {
        quoteDepth += 1;
        if (quoteDepth + listIndents.length > MAX_MARKDOWN_DEPTH) {
          throw new Error("This Markdown file is nested too deeply to import.");
        }
        pos = wsPos + 1;
        col = wsCol + 1;
        continue;
      }
      const listMatch = rawLine
        .slice(wsPos)
        .match(/^(?:[-+*]|\d{1,9}[.)])(?:[ \t]+|$)/);
      if (listMatch) {
        sawListMarker = true;
        while (listIndents.length > 0 && listIndents[listIndents.length - 1] >= wsCol) {
          listIndents.pop();
        }
        listIndents.push(wsCol);
        if (quoteDepth + listIndents.length > MAX_MARKDOWN_DEPTH) {
          throw new Error("This Markdown file is nested too deeply to import.");
        }
        const matched = listMatch[0];
        col = wsCol;
        for (const ch of matched) {
          col += ch === "\t" ? 4 - (col % 4) : 1;
        }
        pos = wsPos + matched.length;
        continue;
      }
      break;
    }

    if (!sawListMarker) {
      const rest = rawLine.slice(pos);
      if (rest.trim() === "") continue;
      const leading = rest.match(/^[ \t]*/)[0].replace(/\t/g, "    ").length;
      if (leading === 0) listIndents.length = 0;
    }
  }
}

function validateMarkdownRoot(root) {
  const stack = [{ node: root, depth: 0 }];
  let nodeCount = 0;

  while (stack.length > 0) {
    const { node, depth } = stack.pop();
    nodeCount += 1;
    if (nodeCount > MAX_MARKDOWN_NODES) {
      throw new Error("This document has too many elements to export as Markdown.");
    }
    if (depth > MAX_MARKDOWN_DEPTH) {
      throw new Error("This document is nested too deeply to export as Markdown.");
    }
    for (let child = node.lastChild; child; child = child.previousSibling) {
      stack.push({
        node: child,
        depth: child.nodeType === 1 ? depth + 1 : depth,
      });
    }
  }
}

export function exportHtmlToMarkdown(html) {
  const source = String(html ?? "");
  if (source.length > MAX_MARKDOWN_HTML_CHARS) {
    throw new Error("This document is too large to export as Markdown.");
  }
  const doc = new DOMParser().parseFromString(source, "text/html");
  validateMarkdownRoot(doc.body);

  const olCounters = new WeakMap();
  const service = new TurndownService({
    headingStyle: "atx",
    codeBlockStyle: "fenced",
    bulletListMarker: "-",
  });
  // Track per-<ol> indices in a WeakMap instead of Turndown's O(n^2) indexOf scan.
  service.addRule("listItem", {
    filter: "li",
    replacement(content, node, options) {
      let prefix = `${options.bulletListMarker}   `;
      const parent = node.parentNode;
      if (parent && parent.nodeName === "OL") {
        const index = olCounters.get(parent) ?? 0;
        olCounters.set(parent, index + 1);
        const startAttr = parent.getAttribute("start");
        const parsedStart = startAttr !== null ? Number(startAttr) : NaN;
        const base = Number.isFinite(parsedStart) ? parsedStart : 1;
        prefix = `${base + index}.  `;
      }
      const isParagraph = /\n$/.test(content);
      const trimmed =
        content.replace(/^\n+|\n+$/g, "") + (isParagraph ? "\n" : "");
      const indented = trimmed.replace(
        /\n/gm,
        `\n${" ".repeat(prefix.length)}`,
      );
      return prefix + indented + (node.nextSibling && !/\n$/.test(indented) ? "\n" : "");
    },
  });
  return service.turndown(doc.body);
}

// Strips HTML and rejoins into plain paragraphs for the .txt fallback.
function htmlToPlainText(html) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  return (doc.body.textContent || "").replace(/\n{3,}/g, "\n\n").trim();
}

// Wraps raw text lines into minimal paragraphs TipTap can parse.
function plainTextToHtml(text) {
  const escaped = text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  const paragraphs = escaped
    .split(/\n{2,}/)
    .map((block) => `<p>${block.replace(/\n/g, "<br>")}</p>`)
    .join("");
  return paragraphs || "<p></p>";
}

export default function ImportExportMenu({
  editor,
  onRequestConfirm,
  onOpenTemplates,
  grammarMatches = [],
}) {
  const [open, setOpen] = useState(false);
  const [exportMode, setExportMode] = useState(null);
  const [epubOpen, setEpubOpen] = useState(false);
  const [docxOpen, setDocxOpen] = useState(false);
  const [exportToast, setExportToast] = useState(null);
  const exportToastTimerRef = useRef(null);
  const containerRef = useRef(null);
  const fileInputRef = useRef(null);

  function showExportToast(fileName) {
    clearTimeout(exportToastTimerRef.current);
    setExportToast(`Exported ${fileName}`);
    exportToastTimerRef.current = setTimeout(() => {
      exportToastTimerRef.current = null;
      setExportToast(null);
    }, 3200);
  }

  useEffect(() => () => clearTimeout(exportToastTimerRef.current), []);

  useEffect(() => {
    if (!open) return;
    const handleClick = (event) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, [open]);

  function handleExport(kind) {
    setOpen(false);
    if (!editor) return;
    if (kind === "html") {
      downloadBlob(
        sanitizeExportHtml(editor.getHTML()),
        "document.html",
        "text/html"
      );
      showExportToast("document.html");
    } else if (kind === "txt") {
      const text = htmlToPlainText(editor.getHTML());
      downloadBlob(text, "document.txt", "text/plain");
      showExportToast("document.txt");
    } else if (kind === "md") {
      try {
        const md = exportHtmlToMarkdown(editor.getHTML());
        downloadBlob(md, "document.md", "text/markdown");
        showExportToast("document.md");
      } catch (err) {
        onRequestConfirm?.({
          title: "Export Failed",
          message: err?.message || "Could not export this document as Markdown.",
          confirmLabel: "OK",
          variant: "danger",
          onConfirm: null,
        });
      }
    } else if (kind === "pdf" || kind === "styled-html") {
      setOpen(false);
      setExportMode(kind === "pdf" ? "pdf" : "html");
    } else if (kind === "epub") {
      setOpen(false);
      setEpubOpen(true);
    } else if (kind === "docx") {
      setOpen(false);
      setDocxOpen(true);
    }
  }

  function triggerImport() {
    setOpen(false);
    requestAnimationFrame(() => fileInputRef.current?.click());
  }

  function handleFile(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !editor) return;

    const lower = file.name.toLowerCase();
    if (lower.endsWith(".docx")) {
      if (file.size > MAX_DOCX_COMPRESSED_BYTES) {
        onRequestConfirm?.({
          title: "Import Failed",
          message: `Could not import "${file.name}". This .docx file exceeds the 25 MB import limit.`,
          confirmLabel: "OK",
          variant: "danger",
          onConfirm: null,
        });
        return;
      }
    } else if (file.size > MAX_TEXT_IMPORT_BYTES) {
      onRequestConfirm?.({
        title: "Import Failed",
        message: `Could not import "${file.name}". This file exceeds the 10 MB import limit.`,
        confirmLabel: "OK",
        variant: "danger",
        onConfirm: null,
      });
      return;
    }

    const processImport = async () => {
      try {
        let html;
        if (lower.endsWith(".txt")) {
          html = plainTextToHtml(await file.text());
        } else if (lower.endsWith(".md") || lower.endsWith(".markdown")) {
          const markdown = await file.text();
          validateMarkdownImportDepth(markdown);
          html = marked.parse(markdown);
        } else if (lower.endsWith(".docx")) {
          const { docxToHtml } = await import("./docxImport.js");
          html = (await docxToHtml(await file.arrayBuffer())).html;
        } else {
          // .html / .htm / fallback: assume HTML
          html = await file.text();
        }
        editor.commands.setContent(html);
      } catch (err) {
        console.error("Import failed:", err);
        const message =
          lower.endsWith(".docx") &&
          /(password|encrypted|not a zip)/i.test(String(err?.message || err))
            ? "This document is password-protected or not a valid .docx file."
            : `Could not import "${file.name}". ${err?.message || ""}`;
        onRequestConfirm?.({
          title: "Import Failed",
          message,
          confirmLabel: "OK",
          variant: "danger",
          onConfirm: null,
        });
      }
    };

    if (onRequestConfirm) {
      onRequestConfirm({
        title: "Overwrite Document?",
        message:
          "Importing a new file will permanently overwrite your current document. Do you want to continue?",
        confirmLabel: "Import File",
        variant: "warning",
        onConfirm: processImport,
      });
    } else {
      processImport();
    }
  }

  const itemClass =
    "lex-import-export-item flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-sm text-ink transition-colors hover:bg-hairline/60";

  const sectionClass =
    "px-2.5 pb-1 pt-2 font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-muted";

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        title="Import / Export"
        aria-label="Import / Export"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={
          "flex h-8 w-8 items-center justify-center rounded border-transparent text-muted transition-colors " +
          (open ? "bg-ink text-white" : "hover:bg-hairline/60 hover:text-ink")
        }
      >
        <Export size={16} weight="bold" />
      </button>
      {open && (
        <div className="lex-import-export-menu absolute right-0 z-30 mt-1 w-56 rounded border border-hairline bg-canvas p-1 shadow-lg">
          <button type="button" className={itemClass} onClick={triggerImport}>
            <DownloadSimple size={16} weight="bold" className="text-muted" />
            Import File…
          </button>
          <p className={sectionClass}>Quick Export</p>
          <button
            type="button"
            className={itemClass}
            onClick={() => handleExport("html")}
          >
            <FileHtml size={16} weight="bold" className="text-muted" />
            Export as HTML
          </button>
          <button
            type="button"
            className={itemClass}
            onClick={() => handleExport("txt")}
          >
            <FileText size={16} weight="bold" className="text-muted" />
            Export as Plain Text
          </button>
          <button
            type="button"
            className={itemClass}
            onClick={() => handleExport("md")}
          >
            <FileMd size={16} weight="bold" className="text-muted" />
            Export as Markdown
          </button>
          <p className={sectionClass}>Rich Export</p>
          <button
            type="button"
            className={itemClass}
            onClick={() => handleExport("styled-html")}
          >
            <FileHtml size={16} weight="bold" className="text-muted" />
            Export as Styled HTML…
          </button>
          <button
            type="button"
            className={itemClass}
            onClick={() => handleExport("pdf")}
          >
            <FilePdf size={16} weight="bold" className="text-muted" />
            Export as PDF…
          </button>
          <button
            type="button"
            className={itemClass}
            onClick={() => handleExport("epub")}
          >
            <Book size={16} weight="bold" className="text-muted" />
            Export as EPUB…
          </button>
          <button
            type="button"
            className={itemClass}
            onClick={() => handleExport("docx")}
          >
            <FileDoc size={16} weight="bold" className="text-muted" />
            Export as DOCX…
          </button>
          <p className={sectionClass}>Templates</p>
          <button
            type="button"
            className={itemClass}
            onClick={() => {
              setOpen(false);
              onOpenTemplates?.();
            }}
          >
            <SquaresFour size={16} weight="bold" className="text-muted" />
            Template Gallery…
          </button>
        </div>
      )}
      {/* Always mounted (not gated by {open}) so the ref stays valid
          when triggerImport() clicks it after closing the dropdown. */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".html,.htm,.txt,.md,.markdown,.docx"
        className="hidden"
        onChange={handleFile}
      />
      {exportMode && (
        <ExportOptionsModal
          editor={editor}
          mode={exportMode}
          onClose={() => setExportMode(null)}
          onExported={showExportToast}
        />
      )}
      {epubOpen && (
        <EpubMetadataModal
          editor={editor}
          onClose={() => setEpubOpen(false)}
          onExported={showExportToast}
        />
      )}
      {docxOpen && (
        <DocxExportModal
          editor={editor}
          matches={grammarMatches}
          onClose={() => setDocxOpen(false)}
          onExported={showExportToast}
        />
      )}
      {exportToast && (
        <div
          data-testid="export-toast"
          role="status"
          aria-live="polite"
          className="lex-zoom-toast lex-no-print fixed bottom-6 left-1/2 z-[70] rounded-full border border-hairline bg-white px-4 py-2 font-sans text-[12px] font-medium text-ink shadow-[0_12px_32px_-12px_rgba(17,17,17,0.28),0_2px_8px_rgba(17,17,17,0.06)]"
        >
          {exportToast}
        </div>
      )}
    </div>
  );
}
