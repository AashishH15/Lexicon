import { createElement, Fragment, useMemo } from "react";
import { X, ArrowUp } from "@phosphor-icons/react";
import { marked } from "marked";
import { openExternalUrl } from "./api.js";

function displayVersion(version) {
  const normalized = String(version || "").replace(/^v/i, "");
  return normalized ? `v${normalized}` : "";
}

function safeHref(href) {
  try {
    const parsed = new URL(String(href || ""));
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.href;
    }
  } catch {
    return null;
  }
  return null;
}

function renderTokens(tokens, keyPrefix) {
  if (!Array.isArray(tokens)) return null;
  return tokens.map((token, index) => renderToken(token, `${keyPrefix}-${index}`));
}

function renderInline(tokens, fallback, keyPrefix) {
  if (Array.isArray(tokens) && tokens.length > 0) {
    return renderTokens(tokens, keyPrefix);
  }
  return String(fallback || "");
}

function renderToken(token, key) {
  if (!token || typeof token !== "object") return null;

  switch (token.type) {
    case "space":
    case "def":
      return null;
    case "html":
      // Show raw HTML as text so React escapes it and no tag becomes active.
      return createElement(Fragment, { key }, token.text || "");
    case "image":
      // Skip images so release notes cannot load remote resources.
      return null;
    case "heading": {
      const depth = Math.min(6, Math.max(1, Number(token.depth) || 1));
      return createElement(
        `h${depth}`,
        { key },
        renderInline(token.tokens, token.text, key)
      );
    }
    case "paragraph":
      return createElement(
        "p",
        { key },
        renderInline(token.tokens, token.text, key)
      );
    case "text":
    case "escape":
      return createElement(
        Fragment,
        { key },
        renderInline(token.tokens, token.text, key)
      );
    case "strong":
    case "em":
    case "del":
      return createElement(
        token.type,
        { key },
        renderInline(token.tokens, token.text, key)
      );
    case "codespan":
      return createElement("code", { key }, token.text || "");
    case "code":
      return createElement(
        "pre",
        { key },
        createElement("code", null, token.text || "")
      );
    case "blockquote":
      return createElement(
        "blockquote",
        { key },
        renderInline(token.tokens, token.text, key)
      );
    case "list": {
      const items = Array.isArray(token.items) ? token.items : [];
      const start = Number(token.start);
      const props = { key };
      if (token.ordered && Number.isInteger(start) && start > 1) {
        props.start = start;
      }
      return createElement(
        token.ordered ? "ol" : "ul",
        props,
        items.map((item, index) => renderToken(item, `${key}-item-${index}`))
      );
    }
    case "list_item":
      return createElement(
        "li",
        { key },
        renderInline(token.tokens, token.text, key)
      );
    case "link": {
      const children = renderInline(token.tokens, token.text, key);
      const href = safeHref(token.href);
      if (!href) {
        return createElement(Fragment, { key }, children);
      }
      return createElement(
        "a",
        {
          key,
          href,
          rel: "noopener noreferrer",
          target: "_blank",
          onClick: (event) => {
            event.preventDefault();
            openExternalUrl(href);
          },
          onAuxClick: (event) => {
            if (event.button !== 1) return;
            event.preventDefault();
            openExternalUrl(href);
          },
        },
        children
      );
    }
    case "br":
      return createElement("br", { key });
    case "hr":
      return createElement("hr", { key });
    default:
      return createElement(
        Fragment,
        { key },
        Array.isArray(token.tokens)
          ? renderTokens(token.tokens, key)
          : String(token.text ?? token.raw ?? "")
      );
  }
}

export default function UpdateModal({ update, onClose, onInstall }) {
  const versionStr = displayVersion(update?.version);
  const notes = update?.body || update?.notes || "No release details provided.";

  const tokens = useMemo(() => {
    if (!notes) return [];
    const text = String(notes);
    try {
      return marked.lexer(text, { gfm: true, breaks: true });
    } catch {
      return [{ type: "paragraph", tokens: [{ type: "text", text }] }];
    }
  }, [notes]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div
        className="flex max-h-[85vh] h-auto w-full max-w-md flex-col overflow-hidden rounded-2xl border border-hairline bg-canvas shadow-2xl"
        role="dialog"
        aria-modal="true"
        aria-labelledby="update-title"
      >
        <div className="flex items-center justify-between border-b border-hairline px-6 py-4">
          <p id="update-title" className="font-sans text-sm font-semibold text-ink">
            Update available {versionStr ? `(${versionStr})` : ""}
          </p>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-muted transition-colors hover:bg-hairline/60 hover:text-ink"
            aria-label="Close"
          >
            <X size={16} weight="bold" />
          </button>
        </div>

        <div className="lex-scroll min-h-0 flex-1 overflow-y-auto px-6 py-5 font-sans text-sm text-ink leading-relaxed">
          <p className="mb-2 font-mono text-[10px] uppercase tracking-wider text-muted font-semibold">
            Release Notes
          </p>
          <div className="lex-release-notes rounded-lg bg-hairline/30 p-3 font-sans text-xs text-ink/90 border border-hairline/50 overflow-x-auto space-y-2 [&_h1]:font-bold [&_h1]:text-sm [&_h1]:mt-2 [&_h1]:mb-1 [&_h2]:font-bold [&_h2]:text-xs [&_h2]:mt-2 [&_h2]:mb-1 [&_h3]:font-semibold [&_h3]:text-xs [&_h3]:mt-2 [&_h3]:mb-1 [&_ul]:list-disc [&_ul]:pl-4 [&_ol]:list-decimal [&_ol]:pl-4 [&_li]:my-0.5 [&_p]:my-1 [&_code]:bg-hairline/60 [&_code]:px-1 [&_code]:py-0.5 [&_code]:rounded [&_code]:font-mono [&_code]:text-[11px] [&_pre]:bg-hairline/60 [&_pre]:p-2 [&_pre]:rounded [&_pre]:overflow-x-auto">
            {renderTokens(tokens, "release-note")}
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-hairline px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded px-3 py-2 font-sans text-sm text-muted transition-colors hover:text-ink"
          >
            Remind me later
          </button>
          <button
            type="button"
            onClick={() => {
              onClose();
              onInstall();
            }}
            className="flex items-center gap-1.5 rounded bg-pale-blue-text px-4 py-2 font-sans text-sm font-medium text-white shadow-sm transition-colors hover:bg-pale-blue-text/90"
          >
            <ArrowUp size={16} weight="bold" /> Update & restart
          </button>
        </div>
      </div>
    </div>
  );
}
