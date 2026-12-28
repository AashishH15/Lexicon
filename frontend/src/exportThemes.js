// Export theme presets + the semantic print/export helpers.
//
// Every theme is one CSS string: screen rules (typography the exported HTML
// uses when opened in a browser and during printing) followed by an
// `@media print` block with page rules. Selectors target `.ProseMirror`,
// which the exported HTML wrapper carries.

import { invoke } from "@tauri-apps/api/core";
import {
  MAX_LATEX_LENGTH,
  SAFE_KATEX_OPTIONS,
} from "./mathematicsWithInputRules.js";

const BASE_EXPORT_CSS = `
html { font-size: 16px; }
body {
  margin: 0;
  background: #fff;
  color: #1a1a1a;
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}
.lex-export { max-width: 46rem; margin: 0 auto; padding: 2.5rem 2rem 4rem; }
.ProseMirror {
  outline: none;
  user-select: text;
  -webkit-user-select: text;
}
.ProseMirror img { max-width: 100%; height: auto; }
.ProseMirror li > p { margin: 0; }
@page { margin: 1in; }
@media print {
  html, body { background: #fff; }
  .lex-export { max-width: none; margin: 0; padding: 0; }
  *, *::before, *::after {
    backdrop-filter: none !important;
    filter: none !important;
    transform: none !important;
    perspective: none !important;
    box-shadow: none !important;
    text-shadow: none !important;
  }
}
`;

export const EXPORT_THEMES = [
  {
    id: "academic",
    name: "Academic / Formal",
    description:
      "Serif (Times New Roman / Computer Modern), 1.5 line height, CSS-numbered section headers, running header and page footer.",
    css: `
.ProseMirror {
  font-family: "Times New Roman", "Computer Modern", "STIX Two Text", Georgia, serif;
  line-height: 1.5;
  color: #1a1a1a;
  counter-reset: lex-section;
}
.ProseMirror h1 { font-size: 1.6em; text-align: center; margin: 0 0 0.5em; }
.ProseMirror h2 { font-size: 1.25em; font-weight: 700; margin: 1.4em 0 0.5em; counter-reset: lex-subsection; counter-increment: lex-section; }
.ProseMirror h2::before { content: counter(lex-section) ". "; }
.ProseMirror h3 { font-size: 1.1em; font-weight: 700; margin: 1.2em 0 0.4em; counter-increment: lex-subsection; }
.ProseMirror h3::before { content: counter(lex-section) "." counter(lex-subsection) " "; }
.ProseMirror p { margin: 0 0 0.75em; text-align: justify; }
.ProseMirror a { color: #1f6c9f; }
.ProseMirror blockquote { border-left: 3px solid #999; margin: 1em 0; padding: 0.25em 0 0.25em 1em; color: #333; }
.ProseMirror table { border-collapse: collapse; width: 100%; margin: 1em 0; }
.ProseMirror table th, .ProseMirror table td { border: 1px solid #666; padding: 6px 10px; text-align: left; }
.ProseMirror table th { background: #eee; }
.ProseMirror pre { font-family: "Courier New", monospace; font-size: 0.85em; background: #f5f5f5; padding: 0.75em; }
.ProseMirror ol, .ProseMirror ul { margin: 0.5em 0 0.75em 1.5em; }
.ProseMirror li { margin: 0.15em 0; }
@page { size: letter; margin: 1in; }
@page {
  @top-center { content: "Lexicon"; font-family: Georgia, serif; font-size: 9pt; color: #666; }
  @bottom-center { content: counter(page); font-family: Georgia, serif; font-size: 10pt; color: #666; }
}
@media print {
  .ProseMirror { font-size: 12pt; line-height: 1.5; }
  h1, h2, h3, h4 { break-after: avoid; }
  table, pre, blockquote { break-inside: avoid; }
  .ProseMirror a { text-decoration: none; }
}
`,
  },
  {
    id: "novel",
    name: "Novel / Literary",
    description:
      "Classic Garamond/Georgia layout, 1-inch margins, centered chapter headers, first-line indents, and a drop cap on the first paragraph after the opening scene break.",
    css: `
.ProseMirror {
  font-family: Garamond, "EB Garamond", Georgia, "Times New Roman", serif;
  color: #1a1a1a;
}
.ProseMirror h1 { text-align: center; font-size: 1.5em; letter-spacing: 0.04em; margin: 1.8em 0 1em; }
.ProseMirror h2 { text-align: center; font-size: 1.25em; margin: 1.6em 0 0.8em; }
.ProseMirror p { margin: 0; text-indent: 0.5in; text-align: justify; }
.ProseMirror h1 + p, .ProseMirror h2 + p, .ProseMirror blockquote p { text-indent: 0; }
.ProseMirror blockquote { margin: 0 2em; font-style: italic; }
.ProseMirror hr:first-of-type + h1 + p::first-letter {
  float: left;
  font-size: 3.2em;
  line-height: 0.85;
  padding-right: 0.08em;
  font-family: Georgia, serif;
}
.ProseMirror table { border-collapse: collapse; width: 100%; }
.ProseMirror table th, .ProseMirror table td { border: 1px solid #bbb; padding: 5px 8px; }
.ProseMirror table th { font-weight: 700; }
.ProseMirror pre { font-family: "Courier New", monospace; font-size: 0.9em; }
@page { size: letter; margin: 1in; }
@media print {
  .ProseMirror { font-size: 12pt; }
  h1, h2 { break-after: avoid; }
  p { orphans: 2; widows: 2; }
}
`,
  },
  {
    id: "minimal",
    name: "Minimalist / Modern",
    description:
      "Sans-serif Inter, bold monochrome accents, high-contrast blockquotes, and crisp table rules with dark code blocks.",
    css: `
.ProseMirror {
  font-family: Inter, "Geist Sans", "Helvetica Neue", Arial, sans-serif;
  line-height: 1.7;
  color: #16181d;
}
.ProseMirror h1 { font-size: 1.9em; font-weight: 800; letter-spacing: -0.02em; margin: 0 0 0.4em; }
.ProseMirror h2 { font-size: 1.35em; font-weight: 700; margin: 1.5em 0 0.4em; padding-bottom: 0.25em; border-bottom: 3px solid #16181d; }
.ProseMirror h3 { font-size: 1.1em; font-weight: 700; margin: 1.2em 0 0.3em; }
.ProseMirror p { margin: 0 0 1em; }
.ProseMirror a { color: #1f6c9f; text-decoration: underline; text-underline-offset: 2px; }
.ProseMirror blockquote {
  border-left: 4px solid #16181d;
  background: #f4f4f2;
  padding: 0.75em 1.25em;
  margin: 1em 0;
  font-size: 1.05em;
  line-height: 1.6;
}
.ProseMirror table { border-collapse: collapse; width: 100%; margin: 1em 0; }
.ProseMirror table th, .ProseMirror table td { border: 1px solid #d8d8d4; padding: 7px 10px; text-align: left; }
.ProseMirror table th { border-bottom-width: 3px; border-bottom-color: #16181d; background: #fafaf8; }
.ProseMirror pre {
  background: #16181d;
  color: #f4f4f2;
  padding: 1em;
  border-radius: 8px;
  font-size: 0.85em;
  overflow-x: auto;
}
.ProseMirror code { font-family: "JetBrains Mono", ui-monospace, monospace; }
.ProseMirror li { margin: 0.2em 0; }
.ProseMirror hr { border: 0; border-top: 1px solid #d8d8d4; margin: 2em 0; }
@page { size: letter; margin: 0.75in; }
@media print {
  .ProseMirror { font-size: 11pt; }
  h1, h2, h3 { break-after: avoid; }
  table, pre, blockquote { break-inside: avoid; }
}
`,
  },
  {
    id: "executive",
    name: "Executive / Corporate",
    description:
      "Modern sans-serif, navy corporate header bars, clean card-style callout boxes, branded gold accent rules, running header and page footer.",
    css: `
.ProseMirror {
  font-family: "Segoe UI", "Helvetica Neue", Arial, sans-serif;
  line-height: 1.6;
  color: #1c2333;
}
.ProseMirror h1 {
  background: #16233e;
  color: #fff;
  padding: 0.6em 1em;
  margin: 0 0 0.75em;
  font-size: 1.5em;
  letter-spacing: 0.01em;
  border-left: 6px solid #d9a441;
}
.ProseMirror h2 { color: #16233e; font-size: 1.2em; margin: 1.4em 0 0.4em; padding-bottom: 0.2em; border-bottom: 2px solid #d9a441; }
.ProseMirror h3 { color: #16233e; font-size: 1.05em; margin: 1.1em 0 0.3em; }
.ProseMirror p { margin: 0 0 0.8em; }
.ProseMirror a { color: #1f6c9f; }
.ProseMirror blockquote {
  border: 1px solid #d9d9d6;
  border-radius: 10px;
  background: #f6f5f1;
  box-shadow: 0 1px 3px rgba(22, 35, 62, 0.08);
  padding: 0.9em 1.25em;
  margin: 1em 0;
}
.ProseMirror table { border-collapse: collapse; width: 100%; margin: 1em 0; }
.ProseMirror table th { background: #16233e; color: #fff; padding: 8px 10px; text-align: left; }
.ProseMirror table td { border-bottom: 1px solid #d9d9d6; padding: 7px 10px; }
.ProseMirror pre { background: #16233e; color: #f6f5f1; padding: 0.9em 1em; border-radius: 8px; font-size: 0.85em; }
.ProseMirror hr { border: 0; border-top: 2px solid #d9a441; margin: 1.5em 0; }
.ProseMirror li { margin: 0.15em 0; }
@page { size: letter; margin: 0.8in; }
@page {
  @top-center { content: "Lexicon"; font-family: "Segoe UI", Arial, sans-serif; font-size: 9pt; color: #666; }
  @bottom-right { content: counter(page); font-family: "Segoe UI", Arial, sans-serif; font-size: 10pt; color: #666; }
}
@media print {
  .ProseMirror { font-size: 11pt; }
  h1, h2, h3 { break-after: avoid; }
  table, pre, blockquote { break-inside: avoid; }
}
`,
  },
];

export function getThemeById(id) {
  return EXPORT_THEMES.find((theme) => theme.id === id) || null;
}

function escapeHtmlText(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => {
    if (ch === "&") return "&amp;";
    if (ch === "<") return "&lt;";
    if (ch === ">") return "&gt;";
    if (ch === '"') return "&quot;";
    return "&#39;";
  });
}

function decodeCssEscapes(css) {
  // Only letters, "-", and "_" can spell a name that the filter must match.
  // Every other character stays escaped, because a decoded quote, backslash, or
  // newline changes how the browser splits the CSS. The trailing space ends the
  // escape, so the next character cannot extend it.
  return css.replace(
    /\\(?:\n|([0-9a-f]{1,6})[ \t\n]?|([^\n])|$)/giu,
    (_, hex, literal) => {
      if (!hex && !literal) return "";
      const code = hex ? Number.parseInt(hex, 16) : literal.codePointAt(0);
      if (code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) {
        return "\\fffd ";
      }
      const ch = String.fromCodePoint(code);
      return /[A-Za-z_-]/.test(ch) ? ch : `\\${code.toString(16)} `;
    }
  );
}

function isKatexFontUrl(target) {
  const value = String(target ?? "").trim();
  // Vite rewrites KaTeX `url(fonts/...)` to hashed `/assets/` or `/node_modules/` paths.
  return (
    /^(?:\.\/)?fonts\/[A-Za-z0-9._-]+$/.test(value) ||
    /^\/node_modules\/katex\/dist\/fonts\/[A-Za-z0-9._-]+$/.test(value) ||
    /^\/assets\/KaTeX_[A-Za-z0-9._-]+\.(?:woff2?|ttf|otf)$/.test(value)
  );
}

function isCssIdentChar(ch) {
  return /[A-Za-z0-9_-]/.test(ch);
}

function skipCssComments(css, index) {
  let i = index;
  while (css[i] === "/" && css[i + 1] === "*") {
    const end = css.indexOf("*/", i + 2);
    // The browser also treats an unclosed comment as open until the end.
    if (end === -1) return css.length;
    i = end + 2;
  }
  return i;
}

function skipCssTrivia(css, index) {
  let i = index;
  while (i < css.length) {
    if (/\s/.test(css[i])) {
      i += 1;
      continue;
    }
    const afterComments = skipCssComments(css, i);
    if (afterComments === i) break;
    i = afterComments;
  }
  return i;
}

function skipCssString(css, index) {
  const quote = css[index];
  let i = index + 1;
  while (i < css.length) {
    // The browser ends a string at an unescaped newline.
    if (css[i] === "\n") return i;
    if (css[i] === "\\") {
      i += 2;
      continue;
    }
    if (css[i] === quote) return i + 1;
    i += 1;
  }
  return css.length;
}

// Returns a space when removal of css[start, end) would join its neighbors into
// a new token, such as "u" and "rl(" or "/" and "*".
function cssCommentGap(css, start, end) {
  const before = css.charAt(start - 1);
  const after = css.charAt(end);
  const joinsComment = before === "/" && after === "*";
  const joinsName =
    /[\w@#\\\u0080-\uffff-]/.test(before) && /[\w(\\\u0080-\uffff-]/.test(after);
  return joinsComment || joinsName ? " " : "";
}

function stripCssComments(css) {
  let out = "";
  let i = 0;
  while (i < css.length) {
    const afterComments = skipCssComments(css, i);
    if (afterComments > i) {
      out += cssCommentGap(css, i, afterComments);
      i = afterComments;
      continue;
    }
    let stop = i + 1;
    if (css[i] === "\\") stop = i + 2;
    else if (css[i] === '"' || css[i] === "'") stop = skipCssString(css, i);
    out += css.slice(i, stop);
    i = stop;
  }
  return out;
}

function findBalancedCssClose(css, openIndex) {
  let depth = 0;
  let i = openIndex;
  while (i < css.length) {
    const ch = css[i];
    const afterComments = skipCssComments(css, i);
    if (afterComments > i) {
      i = afterComments;
      continue;
    }
    if (ch === '"' || ch === "'") {
      i = skipCssString(css, i);
      continue;
    }
    if (ch === "(") depth += 1;
    else if (ch === ")") {
      depth -= 1;
      if (depth === 0) return i;
    }
    i += 1;
  }
  return -1;
}

// Each matcher returns the end of the construct and its safe replacement. An
// unclosed construct runs to the end of the CSS, as it does in the browser.
function matchCssUrl(css, index, allowKatexFonts) {
  if (css.slice(index, index + 3).toLowerCase() !== "url") return null;
  const openIndex = skipCssTrivia(css, index + 3);
  if (css[openIndex] !== "(") return null;
  const first = css[skipCssTrivia(css, openIndex + 1)];
  // Without a quote, the browser ends url() at the first ")".
  const closeIndex =
    first === '"' || first === "'"
      ? findBalancedCssClose(css, openIndex)
      : css.indexOf(")", openIndex);
  if (closeIndex === -1) return { end: css.length, replacement: "url()" };

  const body = css.slice(openIndex + 1, closeIndex).trim();
  const target = body.match(/^(["'])(.*)\1$/)?.[2] ?? body;
  const keep = allowKatexFonts && isKatexFontUrl(target);
  return {
    end: closeIndex + 1,
    replacement: keep ? `url(${body})` : "url()",
  };
}

// CSS Values Level 4 `src()` fetches quoted URLs like `image()` and `image-set()`.
const CSS_URL_FUNCTIONS = ["-webkit-image-set", "image-set", "image", "src"];

function matchCssImageFunction(css, index) {
  if (index > 0 && isCssIdentChar(css[index - 1])) return null;
  // Longest name is `-webkit-image-set` (17). A bounded slice keeps matching O(n).
  const slice = css.slice(index, index + 18).toLowerCase();
  for (const name of CSS_URL_FUNCTIONS) {
    if (!slice.startsWith(name)) continue;
    const afterName = index + name.length;
    if (afterName < css.length && isCssIdentChar(css[afterName])) continue;
    const openIndex = skipCssTrivia(css, afterName);
    if (css[openIndex] !== "(") continue;
    // Chromium fetches a quoted string inside image-set(). Nested functions such
    // as linear-gradient() require a depth count to find the close.
    const closeIndex = findBalancedCssClose(css, openIndex);
    return {
      end: closeIndex === -1 ? css.length : closeIndex + 1,
      replacement: `${name}()`,
    };
  }
  return null;
}

function matchCssImport(css, index) {
  if (css[index] !== "@") return null;
  const nameIndex = skipCssTriviaOrEscapedSpace(css, index + 1);
  if (css.slice(nameIndex, nameIndex + 6).toLowerCase() !== "import") return null;
  let i = nameIndex + 6;
  if (i < css.length && isCssIdentChar(css[i])) return null;

  while (i < css.length) {
    const ch = css[i];
    if (ch === ";") {
      i += 1;
      break;
    }
    if (ch === "{" || ch === "}") break;
    if (ch === '"' || ch === "'") {
      i = skipCssString(css, i);
      continue;
    }
    i =
      matchCssUrl(css, i, false)?.end ??
      matchEscapedCssUrl(css, i)?.end ??
      matchCssImageFunction(css, i)?.end ??
      matchEscapedCssImageFunction(css, i)?.end ??
      i + 1;
  }
  // The space keeps the text on both sides from joining into a new token.
  return { end: i, replacement: " " };
}

function skipCssTriviaOrEscapedSpace(css, index) {
  let i = index;
  while (i < css.length) {
    const afterTrivia = skipCssTrivia(css, i);
    if (afterTrivia > i) {
      i = afterTrivia;
      continue;
    }
    const match = css.slice(i, i + 6).match(/^\\(?:9|a|c|d|20) /i);
    if (match) {
      i += match[0].length;
      continue;
    }
    break;
  }
  return i;
}

function skipEscapedCssString(css, index, quoteEscape) {
  let i = index + quoteEscape.length;
  while (i < css.length) {
    if (css[i] === "\n") return i;
    if (css.startsWith(quoteEscape, i)) return i + quoteEscape.length;
    if (css[i] === "\\") {
      const next = css.indexOf(" ", i + 1);
      i = next === -1 ? css.length : next + 1;
      continue;
    }
    i += 1;
  }
  return css.length;
}

function findBalancedEscapedCssClose(css, openIndex) {
  let depth = 0;
  let i = openIndex;
  while (i < css.length) {
    const afterComments = skipCssComments(css, i);
    if (afterComments > i) {
      i = afterComments;
      continue;
    }
    if (css[i] === '"' || css[i] === "'") {
      i = skipCssString(css, i);
      continue;
    }
    if (css.startsWith("\\22 ", i)) {
      i = skipEscapedCssString(css, i, "\\22 ");
      continue;
    }
    if (css.startsWith("\\27 ", i)) {
      i = skipEscapedCssString(css, i, "\\27 ");
      continue;
    }
    if (css.startsWith("\\28 ", i)) {
      depth += 1;
      i += 4;
      continue;
    }
    if (css[i] === "(") {
      depth += 1;
      i += 1;
      continue;
    }
    if (css.startsWith("\\29 ", i)) {
      depth -= 1;
      if (depth === 0) return { index: i, length: 4 };
      i += 4;
      continue;
    }
    if (css[i] === ")") {
      depth -= 1;
      if (depth === 0) return { index: i, length: 1 };
      i += 1;
      continue;
    }
    i += 1;
  }
  return null;
}

function matchEscapedCssUrl(css, index) {
  if (css.slice(index, index + 3).toLowerCase() !== "url") return null;
  if (index > 0 && isCssIdentChar(css[index - 1])) return null;
  const openIndex = skipCssTriviaOrEscapedSpace(css, index + 3);
  if (!css.startsWith("\\28 ", openIndex)) return null;
  const close = findBalancedEscapedCssClose(css, openIndex);
  return {
    end: close ? close.index + close.length : css.length,
    replacement: "url()",
  };
}

function matchEscapedCssImageFunction(css, index) {
  if (index > 0 && isCssIdentChar(css[index - 1])) return null;
  const slice = css.slice(index, index + 18).toLowerCase();
  for (const name of CSS_URL_FUNCTIONS) {
    if (!slice.startsWith(name)) continue;
    const afterName = index + name.length;
    if (afterName < css.length && isCssIdentChar(css[afterName])) continue;
    const openIndex = skipCssTriviaOrEscapedSpace(css, afterName);
    if (!css.startsWith("\\28 ", openIndex)) continue;
    const close = findBalancedEscapedCssClose(css, openIndex);
    return {
      end: close ? close.index + close.length : css.length,
      replacement: `${name}()`,
    };
  }
  return null;
}

function matchEscapedCssImport(css, index) {
  if (!css.startsWith("\\40 ", index)) return null;
  const nameIndex = skipCssTriviaOrEscapedSpace(css, index + 4);
  if (css.slice(nameIndex, nameIndex + 6).toLowerCase() !== "import") return null;
  let i = nameIndex + 6;
  if (i < css.length && isCssIdentChar(css[i])) return null;
  while (i < css.length) {
    const ch = css[i];
    if (ch === ";") {
      i += 1;
      break;
    }
    if (ch === "{" || ch === "}") break;
    if (ch === '"' || ch === "'") {
      i = skipCssString(css, i);
      continue;
    }
    i =
      matchCssUrl(css, i, false)?.end ??
      matchEscapedCssUrl(css, i)?.end ??
      matchCssImageFunction(css, i)?.end ??
      matchEscapedCssImageFunction(css, i)?.end ??
      i + 1;
  }
  return { end: i, replacement: " " };
}

// One pass handles every construct. A separate pass for each one can rewrite
// text that an earlier pass read as a string, and expose a live URL.
function neutralizeCssRequests(css, allowKatexFonts) {
  let out = "";
  let i = 0;
  while (i < css.length) {
    // A removed line continuation can create a comment after the first strip.
    const afterComments = skipCssComments(css, i);
    if (afterComments > i) {
      out += cssCommentGap(css, i, afterComments);
      i = afterComments;
      continue;
    }
    if (css[i] === '"' || css[i] === "'") {
      const stop = skipCssString(css, i);
      out += css.slice(i, stop);
      i = stop;
      continue;
    }
    const match =
      matchCssImport(css, i) ||
      matchEscapedCssImport(css, i) ||
      matchCssUrl(css, i, allowKatexFonts) ||
      matchEscapedCssUrl(css, i) ||
      matchCssImageFunction(css, i) ||
      matchEscapedCssImageFunction(css, i);
    if (match) {
      out += match.replacement;
      i = match.end;
      continue;
    }
    out += css[i];
    i += 1;
  }
  return out;
}

function sanitizeCssText(css, { allowKatexFonts = false } = {}) {
  // The browser reads every CSS line break as "\n".
  const source = String(css ?? "").replace(/\r\n?|\f/g, "\n");
  // Strip comments before the decode step. A comment ends at the first "*/", even
  // after a backslash, and the decode step would change that closer.
  const decoded = decodeCssEscapes(stripCssComments(source));
  // Escape "<" last so that "</style>" cannot close the style block.
  return neutralizeCssRequests(decoded, allowKatexFonts).replace(/</g, "\\3c ");
}

const ALLOWED_EXPORT_TAGS = new Set([
  "a",
  "abbr",
  "annotation",
  "b",
  "blockquote",
  "br",
  "caption",
  "cite",
  "code",
  "col",
  "colgroup",
  "dd",
  "del",
  "div",
  "dl",
  "dt",
  "em",
  "figcaption",
  "figure",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "hr",
  "i",
  "img",
  "input",
  "ins",
  "kbd",
  "label",
  "li",
  "mark",
  "math",
  "menclose",
  "mfrac",
  "mi",
  "mlabeledtr",
  "mn",
  "mo",
  "mover",
  "mpadded",
  "mphantom",
  "mrel",
  "mroot",
  "mrow",
  "mspace",
  "msqrt",
  "mstyle",
  "msub",
  "msubsup",
  "msup",
  "mtable",
  "mtd",
  "mtext",
  "mtr",
  "munder",
  "munderover",
  "ol",
  "p",
  "path",
  "pre",
  "q",
  "s",
  "samp",
  "semantics",
  "small",
  "span",
  "strike",
  "strong",
  "sub",
  "sup",
  "svg",
  "table",
  "tbody",
  "td",
  "tfoot",
  "th",
  "thead",
  "time",
  "tr",
  "u",
  "ul",
  "var",
]);

const DROPPED_EXPORT_TAGS = new Set([
  "applet",
  "base",
  "embed",
  "form",
  "frame",
  "frameset",
  "iframe",
  "link",
  "meta",
  "noscript",
  "object",
  "script",
  "style",
  "template",
]);

const GLOBAL_EXPORT_ATTRS = new Set([
  "aria-hidden",
  "class",
  "dir",
  "lang",
  "role",
  "style",
  "title",
]);

const TAG_EXPORT_ATTRS = {
  annotation: new Set(["encoding"]),
  col: new Set(["span", "width"]),
  colgroup: new Set(["span"]),
  div: new Set(["data-latex", "data-type"]),
  img: new Set(["alt", "height", "width"]),
  input: new Set(["checked", "disabled", "type"]),
  li: new Set(["data-checked", "data-type"]),
  math: new Set(["xmlns"]),
  mi: new Set(["mathvariant"]),
  ol: new Set(["start", "type"]),
  path: new Set(["d"]),
  span: new Set(["data-latex", "data-type"]),
  svg: new Set(["height", "preserveaspectratio", "viewbox", "width", "xmlns"]),
  td: new Set(["colspan", "rowspan"]),
  th: new Set(["colspan", "rowspan"]),
  ul: new Set(["data-type"]),
};

const EXPORT_ATTR_NAME_MAP = {
  preserveaspectratio: "preserveAspectRatio",
  viewbox: "viewBox",
};

const SVG_NAMESPACE = "http://www.w3.org/2000/svg";

const ALLOWED_STYLE_PROPERTIES = new Set([
  "background-color",
  "border",
  "border-bottom",
  "border-bottom-color",
  "border-bottom-width",
  "border-collapse",
  "border-color",
  "border-left",
  "border-right",
  "border-right-width",
  "border-style",
  "border-top",
  "border-top-width",
  "border-width",
  "bottom",
  "color",
  "font-family",
  "font-size",
  "font-style",
  "font-weight",
  "height",
  "line-height",
  "margin",
  "margin-bottom",
  "margin-left",
  "margin-right",
  "margin-top",
  "min-width",
  "padding",
  "padding-left",
  "padding-right",
  "position",
  "text-align",
  "text-decoration",
  "text-indent",
  "top",
  "vertical-align",
  "width",
]);

const UNSAFE_STYLE_VALUE_RE =
  /[<>\\]|url\s*\(|(?:-webkit-)?image(?:-set)?\s*\(|src\s*\(|expression\s*\(|@import|javascript:|vbscript:|behavior\s*:|-moz-binding/i;
const SAFE_LINK_PROTOCOLS = new Set(["http:", "https:", "mailto:", "tel:"]);
const SAFE_DATA_IMAGE_RE =
  /^data:image\/(?:png|jpe?g|gif|webp|bmp|avif);base64,[a-z0-9+/=]+$/i;
const SAFE_IMAGE_URL_BASE = "https://lexicon.invalid/";
const SAFE_IMAGE_URL_ORIGIN = "https://lexicon.invalid";

function sanitizeStyleValue(value) {
  const declarations = [];
  for (const declaration of String(value ?? "").split(";")) {
    const colon = declaration.indexOf(":");
    if (colon <= 0) continue;
    const property = declaration.slice(0, colon).trim().toLowerCase();
    const propertyValue = declaration.slice(colon + 1).trim();
    if (!ALLOWED_STYLE_PROPERTIES.has(property)) continue;
    if (!propertyValue || UNSAFE_STYLE_VALUE_RE.test(propertyValue)) continue;
    if (property === "position" && propertyValue.toLowerCase() !== "relative") {
      continue;
    }
    declarations.push(`${property}: ${propertyValue}`);
  }
  return declarations.join("; ");
}

function sanitizeLinkHref(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  try {
    const parsed = new URL(raw);
    return SAFE_LINK_PROTOCOLS.has(parsed.protocol) ? raw : "";
  } catch {
    return "";
  }
}

function sanitizeImageSrc(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  if (SAFE_DATA_IMAGE_RE.test(raw)) return raw;
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) return "";
  try {
    const parsed = new URL(raw, SAFE_IMAGE_URL_BASE);
    if (parsed.protocol !== "https:" || parsed.origin !== SAFE_IMAGE_URL_ORIGIN) {
      return "";
    }
  } catch {
    return "";
  }
  return raw;
}

function copyAllowedAttributes(source, target, tag) {
  const tagAttrs = TAG_EXPORT_ATTRS[tag];
  for (const attr of Array.from(source.attributes)) {
    const name = attr.name.toLowerCase();
    if (name === "style") {
      const safeStyle = sanitizeStyleValue(attr.value);
      if (safeStyle) target.setAttribute("style", safeStyle);
      continue;
    }
    if (GLOBAL_EXPORT_ATTRS.has(name) || tagAttrs?.has(name)) {
      target.setAttribute(EXPORT_ATTR_NAME_MAP[name] || name, attr.value);
    }
  }
}

function appendSanitizedChildren(source, target, outDoc) {
  for (const child of Array.from(source.childNodes)) {
    appendSanitizedNode(child, target, outDoc);
  }
}

function appendSanitizedNode(source, target, outDoc) {
  if (source.nodeType === 3) {
    target.appendChild(outDoc.createTextNode(source.nodeValue || ""));
    return;
  }
  if (source.nodeType !== 1) return;

  const tag = source.tagName.toLowerCase();
  if (DROPPED_EXPORT_TAGS.has(tag)) return;
  if (!ALLOWED_EXPORT_TAGS.has(tag)) {
    appendSanitizedChildren(source, target, outDoc);
    return;
  }

  if (tag === "a") {
    const href = sanitizeLinkHref(source.getAttribute("href"));
    if (!href) {
      appendSanitizedChildren(source, target, outDoc);
      return;
    }
    const link = outDoc.createElement("a");
    copyAllowedAttributes(source, link, tag);
    link.setAttribute("href", href);
    // Keep document links out of the privileged print preview origin.
    link.setAttribute("target", "_blank");
    link.setAttribute("rel", "noopener noreferrer");
    appendSanitizedChildren(source, link, outDoc);
    target.appendChild(link);
    return;
  }

  if (tag === "img") {
    const src = sanitizeImageSrc(source.getAttribute("src"));
    if (!src) return;
    const image = outDoc.createElement("img");
    copyAllowedAttributes(source, image, tag);
    image.setAttribute("src", src);
    target.appendChild(image);
    return;
  }

  if (tag === "input") {
    if ((source.getAttribute("type") || "").toLowerCase() !== "checkbox") return;
    const input = outDoc.createElement("input");
    copyAllowedAttributes(source, input, tag);
    input.setAttribute("type", "checkbox");
    if (source.hasAttribute("checked")) input.setAttribute("checked", "checked");
    if (source.hasAttribute("disabled")) input.setAttribute("disabled", "");
    target.appendChild(input);
    return;
  }

  const element =
    tag === "svg" || tag === "path"
      ? outDoc.createElementNS(SVG_NAMESPACE, tag)
      : outDoc.createElement(tag);
  copyAllowedAttributes(source, element, tag);
  appendSanitizedChildren(source, element, outDoc);
  target.appendChild(element);
}

export function sanitizeExportHtml(html) {
  const source = new DOMParser().parseFromString(String(html ?? ""), "text/html");
  const container = source.createElement("div");
  appendSanitizedChildren(source.body, container, source);
  return container.innerHTML;
}

function appendCustomStyle(doc, customCss) {
  const safeCss = sanitizeCssText(customCss);
  const container = doc?.head || doc?.body || doc?.documentElement;
  if (!safeCss.trim() || !container) return;
  const style = doc.createElement("style");
  style.textContent = safeCss;
  container.appendChild(style);
}

// Wraps editor HTML in a standalone, styled document. The content wrapper
// carries `.ProseMirror` so theme selectors apply unchanged. This document is
// also used as the isolated print surface, so editor decorations and app UI
// are never part of the print tree. KaTeX stylesheet is inlined for
// structure; its font files are not shipped (browser fallback).
export async function buildExportHtml(html, css, title = "Document") {
  let katexCss = "";
  try {
    const mod = await import("katex/dist/katex.min.css?inline");
    katexCss = mod.default || "";
  } catch {
    // Math still renders structurally; fonts fall back to system faces.
  }
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtmlText(title)}</title>
<style>
${BASE_EXPORT_CSS}
${sanitizeCssText(css)}
${sanitizeCssText(katexCss, { allowKatexFonts: true })}
</style>
</head>
<body>
<main class="lex-export ProseMirror">
${sanitizeExportHtml(html)}
</main>
</body>
</html>
`;
}

const PRINT_RESOURCE_TIMEOUT_MS = 5000;
const PRINT_CLEANUP_TIMEOUT_MS = 60000;

function resolveWithin(promise, timeoutMs) {
  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve();
    }, timeoutMs);

    Promise.resolve(promise).then(
      () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      },
      () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      }
    );
  });
}

function waitForDocumentReady(doc) {
  if (!doc || doc.readyState === "complete") return Promise.resolve();

  return resolveWithin(
    new Promise((resolve) => {
      const view = doc.defaultView;
      const cleanup = () => {
        doc.removeEventListener("readystatechange", onReady);
        view?.removeEventListener("load", onLoad);
      };
      const onReady = () => {
        if (doc.readyState !== "complete") return;
        cleanup();
        resolve();
      };
      const onLoad = () => {
        cleanup();
        resolve();
      };
      doc.addEventListener("readystatechange", onReady);
      view?.addEventListener("load", onLoad);
      onReady();
    }),
    PRINT_RESOURCE_TIMEOUT_MS
  );
}

function waitForImage(image) {
  const decode = () => {
    if (typeof image.decode !== "function") return Promise.resolve();
    try {
      return resolveWithin(
        Promise.resolve(image.decode()),
        PRINT_RESOURCE_TIMEOUT_MS
      );
    } catch {
      return Promise.resolve();
    }
  };

  if (image.complete) return decode();

  return resolveWithin(
    new Promise((resolve) => {
      const finish = () => {
        image.removeEventListener("load", finish);
        image.removeEventListener("error", finish);
        resolve();
      };
      image.addEventListener("load", finish, { once: true });
      image.addEventListener("error", finish, { once: true });
    }),
    PRINT_RESOURCE_TIMEOUT_MS
  ).then(decode);
}

async function renderPrintMath(doc) {
  const mathNodes = Array.from(
    doc.querySelectorAll('[data-type="inline-math"], [data-type="block-math"]')
  );
  if (!mathNodes.length) return;

  let katex = null;
  try {
    const mod = await import("katex");
    katex = mod.default || mod;
  } catch {
    // The source formula fallback below keeps math content available.
  }

  for (const node of mathNodes) {
    const latex = node.getAttribute("data-latex") || "";
    if (!latex || !katex?.renderToString) {
      if (!node.textContent.trim() && latex) node.textContent = latex;
      continue;
    }
    if (latex.length > MAX_LATEX_LENGTH) {
      // Show the source, so the printed document does not lose the formula.
      node.textContent = latex;
      continue;
    }
    try {
      node.innerHTML = katex.renderToString(latex, {
        ...SAFE_KATEX_OPTIONS,
        displayMode: node.dataset.type === "block-math",
      });
    } catch {
      node.textContent = latex;
    }
  }
}

async function waitForPrintResources(doc) {
  await renderPrintMath(doc);
  await waitForDocumentReady(doc);
  if (doc.fonts?.ready) {
    await resolveWithin(doc.fonts.ready, PRINT_RESOURCE_TIMEOUT_MS);
  }
  await Promise.all(Array.from(doc.images || [], waitForImage));
}

function usesWindowsNativePdf() {
  return (
    typeof window !== "undefined" &&
    Boolean(window.__TAURI_INTERNALS__) &&
    /Windows/i.test(window.navigator?.userAgent || "")
  );
}

async function prepareNativePdfHtml(html, customCss = "") {
  if (typeof DOMParser !== "function") return html;

  const printDocument = new DOMParser().parseFromString(html, "text/html");
  appendCustomStyle(printDocument, customCss);
  await renderPrintMath(printDocument);
  const doctype = printDocument.doctype
    ? `<!DOCTYPE ${printDocument.doctype.name}>`
    : "<!DOCTYPE html>";
  return `${doctype}\n${printDocument.documentElement.outerHTML}`;
}

// Prints an isolated semantic document instead of the live application DOM.
// An off-screen but renderable iframe avoids app chrome, editor decorations,
// and popovers while keeping the source content as normal text nodes.
export async function printExportHtml(html, options = {}) {
  const { customCss = "" } = options || {};
  if (typeof document === "undefined") {
    throw new Error("Print export requires a browser document.");
  }

  if (usesWindowsNativePdf()) {
    const preparedHtml = await prepareNativePdfHtml(html, customCss);
    await invoke("native_pdf_export", { html: preparedHtml });
    return;
  }

  const frame = document.createElement("iframe");
  frame.title = "Lexicon print document";
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  frame.style.cssText =
    "position:fixed;left:-10000px;top:0;width:100vw;height:100vh;" +
    "border:0;pointer-events:none;";
  document.body.appendChild(frame);

  const printDocument = frame.contentDocument;
  const printWindow = frame.contentWindow;
  if (!printDocument || !printWindow) {
    frame.remove();
    throw new Error("Could not create a print document.");
  }

  printDocument.open();
  printDocument.write(html);
  printDocument.close();
  appendCustomStyle(printDocument, customCss);

  try {
    await waitForPrintResources(printDocument);
    if (typeof printWindow.print !== "function") {
      throw new Error("Printing is not available in this window.");
    }
  } catch (error) {
    frame.remove();
    throw error;
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    let cleanupTimer = null;
    const parentWindow =
      typeof window !== "undefined" && window !== printWindow ? window : null;

    const cleanup = () => {
      printWindow.removeEventListener("afterprint", finish);
      parentWindow?.removeEventListener("afterprint", finish);
      if (cleanupTimer) clearTimeout(cleanupTimer);
      frame.remove();
    };
    const finish = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };
    const fail = (error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };

    printWindow.addEventListener("afterprint", finish, { once: true });
    parentWindow?.addEventListener("afterprint", finish, { once: true });
    cleanupTimer = setTimeout(finish, PRINT_CLEANUP_TIMEOUT_MS);

    try {
      printWindow.print();
    } catch (error) {
      fail(error);
    }
  });
}
