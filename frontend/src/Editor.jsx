import { useState, useEffect, useLayoutEffect, useRef, forwardRef } from "react";
import { EditorContent } from "@tiptap/react";
import { BubbleMenu } from "@tiptap/react/menus";
import { getMarkRange } from "@tiptap/core";
import katex from "katex";
import {
  Info,
  CaretUp,
  CaretDown,
  ArrowSquareOut,
  Pen,
  LinkBreak,
  TextB,
  TextItalic,
  TextUnderline,
  TextStrikethrough,
  Highlighter,
  Code,
  Quotes,
  Trash,
  Translate,
  ArrowsOut,
} from "@phosphor-icons/react";
import FormatToolbar from "./FormatToolbar.jsx";
import ToneChart from "./ToneChart.jsx";
import { openExternalUrl } from "./api.js";
import { TYPOGRAPHY_PRESETS } from "./typographyPresets.js";
import { PAPER_TEXTURES } from "./paperTextures.js";
import { EDITOR_WIDTHS } from "./editorWidths.js";
import { setReadingMode, applyReadingMode } from "./readingMode.js";
import { MAX_LATEX_LENGTH, SAFE_KATEX_OPTIONS } from "./mathematicsWithInputRules.js";

// Quick-format actions shown in the selection bubble menu. Each mirrors the
// toggle commands so a second click removes the format from the selection.
const BUBBLE_ACTIONS = [
  { id: "bold", label: "Bold", icon: TextB, isActive: (e) => e.isActive("bold"), run: (e) => e.chain().focus().toggleBold().run() },
  { id: "italic", label: "Italic", icon: TextItalic, isActive: (e) => e.isActive("italic"), run: (e) => e.chain().focus().toggleItalic().run() },
  { id: "underline", label: "Underline", icon: TextUnderline, isActive: (e) => e.isActive("underline"), run: (e) => e.chain().focus().toggleUnderline().run() },
  { id: "strike", label: "Strikethrough", icon: TextStrikethrough, isActive: (e) => e.isActive("strike"), run: (e) => e.chain().focus().toggleStrike().run() },
  { id: "highlight", label: "Highlight", icon: Highlighter, isActive: (e) => e.isActive("highlight"), run: (e) => e.chain().focus().toggleHighlight().run() },
  { id: "blockquote", label: "Blockquote", icon: Quotes, isActive: (e) => e.isActive("blockquote"), run: (e) => e.chain().focus().toggleBlockquote().run() },
  { id: "code", label: "Inline code", icon: Code, isActive: (e) => e.isActive("code"), run: (e) => e.chain().focus().toggleCode().run() },
];

// Marks at a range start. Read the text run at the start position.
// Keep only marks the parent block allows. Fall back to stored marks.
function marksAtRangeStart(state, from) {
  const $from = state.doc.resolve(from);
  const parent = $from.parent;
  if (parent && parent.isTextblock) {
    const after = parent.childAfter($from.parentOffset);
    if (after.node && after.node.isText) {
      return after.node.marks.filter((mark) =>
        parent.type.allowsMarkType(mark.type),
      );
    }
    const before = parent.childBefore($from.parentOffset);
    if (before.node && before.node.isText) {
      return before.node.marks.filter((mark) =>
        parent.type.allowsMarkType(mark.type),
      );
    }
  }
  return state.storedMarks || [];
}

// Replace one range with plain text. Use one chain so one undo restores it.
// Keep marks from the range start. Clamp stale ranges. Never throw.
export function replaceExpressRange(editor, range, text) {
  try {
    if (!editor || !editor.view || !editor.state || !range) {
      return false;
    }
    const clean = typeof text === "string" ? text : "";
    if (!clean) {
      return false;
    }
    const size = editor.state.doc.content.size;
    const from = Math.max(0, Math.min(range.from, size));
    const to = Math.max(from, Math.min(range.to, size));
    const marks = marksAtRangeStart(editor.state, from);
    const content =
      marks.length > 0
        ? {
            type: "text",
            text: clean,
            marks: marks.map((mark) => ({
              type: mark.type.name,
              attrs: mark.attrs,
            })),
          }
        : clean;
    return (
      editor.chain().focus().insertContentAt({ from, to }, content).run() ===
      true
    );
  } catch {
    return false;
  }
}

// Selection bubble over highlighted text. Keep format toggles first.
// The Express button opens the right panel drawer. Same drawer as toolbar.
export function SelectionBubbleMenu({ editor, onExpress, onExpand }) {
  if (!editor) {
    return null;
  }
  return (
    <BubbleMenu
      editor={editor}
      options={{ placement: "top", offset: { mainAxis: 8 } }}
      shouldShow={({ editor: e, from, to }) =>
        from !== to && !e.isActive("codeBlock") && e.isEditable
      }
    >
      <div className="lex-pop lex-paper-surface flex items-center gap-0.5 rounded-lg border border-hairline p-1 shadow-[0_2px_8px_rgba(0,0,0,0.04)]">
        {BUBBLE_ACTIONS.map(({ id, label, icon: Icon, isActive, run }) => {
          const active = isActive(editor);
          return (
            <button
              key={id}
              type="button"
              title={label}
              aria-label={label}
              aria-pressed={active}
              onClick={() => run(editor)}
              className={
                "group flex h-8 w-8 items-center justify-center rounded border text-ink transition-colors " +
                (active
                  ? "border-ink bg-ink text-white"
                  : "border-transparent hover:bg-hairline/60")
              }
            >
              <Icon size={16} weight="bold" className="transition-transform duration-200 group-hover:scale-125" />
            </button>
          );
        })}
        <button
          type="button"
          title="Express in English"
          aria-label="Express in English"
          onClick={() => onExpress && onExpress()}
          className="group flex h-8 w-8 items-center justify-center rounded border border-transparent text-ink transition-colors hover:bg-hairline/60"
        >
          <Translate size={16} weight="bold" className="transition-transform duration-200 group-hover:scale-125" />
        </button>
        <button
          type="button"
          title="Expand"
          aria-label="Expand"
          onClick={() => onExpand && onExpand()}
          className="group flex h-8 w-8 items-center justify-center rounded border border-transparent text-ink transition-colors hover:bg-hairline/60"
        >
          <ArrowsOut size={16} weight="bold" className="transition-transform duration-200 group-hover:scale-125" />
        </button>
      </div>
    </BubbleMenu>
  );
}

export default function Editor({
  editor,
  fontSize,
  lineSpacing,
  editorWidth,
  typographyPreset,
  paperTexture,
  readingMode,
  clarityScore,
  clarityGrade,
  clarityDensity,
  grammarMatches,
  emptyDoc,
  proofreadActive,
  toneResult,
  onExpress,
  onExpand,
}) {
  const hasMetrics = proofreadActive && !emptyDoc;
  // Defensive lookups: an unknown id (corrupt storage, older build) falls
  // back to the catalog default (Current preset, Plain White, Standard
  // width), so the editor never renders a blank or invalid state.
  const typography =
    TYPOGRAPHY_PRESETS.find((p) => p.id === typographyPreset) ??
    TYPOGRAPHY_PRESETS[0];
  const texture =
    PAPER_TEXTURES.find((t) => t.id === paperTexture) ?? PAPER_TEXTURES[0];
  const widthOption =
    EDITOR_WIDTHS.find((w) => w.id === editorWidth) ??
    EDITOR_WIDTHS.find((w) => w.id === "standard") ??
    EDITOR_WIDTHS[0];
  const surroundRef = useRef(null);

  // Reading mode: sync the module-level mode (the Bionic plugin reads it),
  // toggle the OpenDyslexic class, and dispatch a no-op transaction so the
  // plugin's apply() re-evaluates even without a doc change.
  useEffect(() => {
    if (!editor || !surroundRef.current) {
      return;
    }
    setReadingMode(readingMode);
    applyReadingMode(surroundRef.current, readingMode);
    editor.view.dispatch(editor.state.tr);
  }, [editor, readingMode]);
  const [showBreakdown, setShowBreakdown] = useState(false);
  const [collapsed, setCollapsed] = useState(() => {
    const saved = localStorage.getItem("lexicon:metricsCollapsed");
    return saved === null ? true : saved === "true";
  });

  const detailed = showBreakdown && !collapsed;
  const [linkPopover, setLinkPopover] = useState(null);
  const linkPopoverRef = useRef(null);

  function toggleCollapsed() {
    setCollapsed((current) => {
      const next = !current;
      localStorage.setItem("lexicon:metricsCollapsed", String(next));
      return next;
    });
  }

  // Link handling inside the editor:
  //  - Hovering a link opens the inline edit/delete popover.
  //  - The popover remains visible until clicked outside (click-away) or explicitly closed.
  useEffect(() => {
    if (!editor) {
      return;
    }
    const dom = editor.view.dom;
    const handleOver = (event) => {
      const anchor = event.target.closest("a");
      if (!anchor || !anchor.href) {
        return;
      }
      const rect = anchor.getBoundingClientRect();
      // Resolve the link's exact document range so edits/removals target
      // this link even when the editor caret is elsewhere.
      const pos = editor.view.posAtDOM(anchor, 0);
      const $pos = editor.state.doc.resolve(pos);
      const range = getMarkRange($pos, editor.state.schema.marks.link);
      setLinkPopover({
        href: anchor.getAttribute("href") || "",
        rect: { top: rect.top, left: rect.left, bottom: rect.bottom },
        from: range ? range.from : null,
        to: range ? range.to : null,
      });
    };
    dom.addEventListener("mouseover", handleOver);
    return () => {
      dom.removeEventListener("mouseover", handleOver);
    };
  }, [editor]);

  // Click-away close: dismiss the popover when clicking outside it.
  useEffect(() => {
    if (!linkPopover) {
      return;
    }
    const handleAway = (event) => {
      if (
        linkPopoverRef.current &&
        !linkPopoverRef.current.contains(event.target)
      ) {
        setLinkPopover(null);
      }
    };
    document.addEventListener("mousedown", handleAway);
    return () => document.removeEventListener("mousedown", handleAway);
  }, [linkPopover]);

  function requestLink(editorInstance) {
    if (!editorInstance) {
      return;
    }
    const { from, to } = editorInstance.state.selection;
    if (from === to) {
      return;
    }
    const rect = editorInstance.view.coordsAtPos(from);
    setLinkPopover({
      href: editorInstance.getAttributes("link").href || "",
      rect: { top: rect.top, left: rect.left, bottom: rect.bottom },
      addMode: true,
      from,
      to,
    });
  }

  function applyLink(href) {
    const url = href.trim();
    if (!url || !linkPopover || linkPopover.from == null) {
      return;
    }
    editor
      .chain()
      .focus()
      .setTextSelection({ from: linkPopover.from, to: linkPopover.to })
      .setLink({ href: url })
      .run();
    setLinkPopover(null);
  }

  function removeLink() {
    if (!linkPopover || linkPopover.from == null) {
      return;
    }
    editor
      .chain()
      .focus()
      .setTextSelection({ from: linkPopover.from, to: linkPopover.to })
      .unsetLink()
      .run();
    setLinkPopover(null);
  }

  // Math editor popover
  const [mathEdit, setMathEdit] = useState(null);
  const mathPopoverRef = useRef(null);

  // Ghost example shown as gray placeholder text in the empty input
  const MATH_GHOST = {
    inline: "\\int_0^\\infty e^{-x^2} dx",
    block: "\\sum_{i=1}^{n} x_i",
  };

  // LaTeX used for the pending placeholder node.
  const PENDING_LATEX = " ";

  function openMathEditor({ kind, pos, latex, isNew = false }) {
    if (!editor) {
      return;
    }
    const coords = editor.view.coordsAtPos(pos);
    setMathEdit({
      kind,
      pos,
      latex: latex ?? "",
      isNew,
      rect: { top: coords.top, left: coords.left, bottom: coords.bottom },
    });
  }

  function requestMath(editorInstance, kind) {
    if (!editorInstance) {
      return;
    }
    const pos = editorInstance.state.selection.$from.pos;
    if (kind === "block") {
      editorInstance.chain().focus().insertBlockMath({ latex: PENDING_LATEX, pos }).run();
    } else {
      editorInstance.chain().focus().insertInlineMath({ latex: PENDING_LATEX, pos }).run();
    }
    openMathEditor({ kind, pos, latex: "", isNew: true });
  }

  function applyMath(latex) {
    if (!mathEdit) {
      return;
    }
    const trimmed = latex.trim();
    if (trimmed.length > MAX_LATEX_LENGTH) {
      return;
    }
    const { kind, pos, isNew } = mathEdit;
    const type = kind === "block" ? "blockMath" : "inlineMath";
    if (!trimmed) {
      // No formula: remove the pending placeholder (new) or the existing node.
      const target = resolveMathPos(pos, type);
      if (kind === "block") {
        editor.chain().focus().deleteBlockMath({ pos: target }).run();
      } else {
        editor.chain().focus().deleteInlineMath({ pos: target }).run();
      }
      setMathEdit(null);
      return;
    }
    if (isNew) {
      // Replace the pending placeholder's latex attribute in-place.
      // Using delete+insert causes DOM duplication because the position
      // shifts after deletion; update* avoids the problem entirely.
      const target = resolveMathPos(pos, type);
      if (kind === "block") {
        editor.chain().focus().updateBlockMath({ latex: trimmed, pos: target }).run();
      } else {
        editor.chain().focus().updateInlineMath({ latex: trimmed, pos: target }).run();
      }
    } else {
      // Update the existing node in place.
      const target = resolveMathPos(pos, type);
      if (kind === "block") {
        editor.chain().focus().updateBlockMath({ latex: trimmed, pos: target }).run();
      } else {
        editor.chain().focus().updateInlineMath({ latex: trimmed, pos: target }).run();
      }
    }
    setMathEdit(null);
  }

  // Dismiss the popover. For a brand-new (pending) equation with nothing
  // committed yet, also remove the placeholder box.
  function closeMathEditor() {
    if (mathEdit && mathEdit.isNew) {
      const { kind, pos } = mathEdit;
      const type = kind === "block" ? "blockMath" : "inlineMath";
      const target = resolveMathPos(pos, type);
      if (kind === "block") {
        editor.chain().focus().deleteBlockMath({ pos: target }).run();
      } else {
        editor.chain().focus().deleteInlineMath({ pos: target }).run();
      }
    }
    setMathEdit(null);
  }

  // Delete the equation outright (trash button). Works for both a brand-new
  // pending box and an existing node.
  function deleteMath() {
    if (!mathEdit) {
      return;
    }
    const { kind, pos } = mathEdit;
    const type = kind === "block" ? "blockMath" : "inlineMath";
    const target = resolveMathPos(pos, type);
    if (kind === "block") {
      editor.chain().focus().deleteBlockMath({ pos: target }).run();
    } else {
      editor.chain().focus().deleteInlineMath({ pos: target }).run();
    }
    setMathEdit(null);
  }

  function resolveMathPos(pos, type) {
    const doc = editor.state.doc;
    const exact = doc.nodeAt(pos);
    if (exact && exact.type.name === type) {
      return pos;
    }
    for (const delta of [-1, 1, -2, 2]) {
      const p = pos + delta;
      if (p < 0 || p > doc.content.size) {
        continue;
      }
      const node = doc.nodeAt(p);
      if (node && node.type.name === type) {
        return p;
      }
    }
    return pos;
  }

  // Listen for edit requests coming from math node clicks (dispatched in
  // App.jsx) and from slash commands (dispatched in slashCommand.js).
  useEffect(() => {
    if (!editor) {
      return;
    }
    const handler = (event) => {
      const { kind, pos, latex } = event.detail || {};
      if (kind !== "inline" && kind !== "block") {
        return;
      }
      openMathEditor({ kind, pos, latex, isNew: false });
    };
    window.addEventListener("lex:edit-math", handler);
    const openHandler = (event) => {
      const { kind, pos, latex } = event.detail || {};
      if (kind !== "inline" && kind !== "block") return;
      openMathEditor({ kind, pos, latex, isNew: true });
    };
    window.addEventListener("lex:open-math", openHandler);
    return () => {
      window.removeEventListener("lex:edit-math", handler);
      window.removeEventListener("lex:open-math", openHandler);
    };
  }, [editor]);


  // Click-away close for the math popover (removes a pending box if any).
  useEffect(() => {
    if (!mathEdit) {
      return;
    }
    const handleAway = (event) => {
      if (
        mathPopoverRef.current &&
        !mathPopoverRef.current.contains(event.target)
      ) {
        closeMathEditor();
      }
    };
    document.addEventListener("mousedown", handleAway);
    return () => document.removeEventListener("mousedown", handleAway);
  }, [mathEdit]);

  return (
    <div className="flex flex-col h-full">
      <div className="lex-no-print mb-3 flex items-center justify-between">
        <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-muted">
          Source Document
        </p>
        <button
          type="button"
          onClick={toggleCollapsed}
          aria-label={collapsed ? "Expand metrics" : "Collapse metrics"}
          aria-expanded={!collapsed}
          title={collapsed ? "Expand metrics" : "Collapse metrics"}
          className="flex h-6 w-6 items-center justify-center rounded text-muted transition-colors hover:bg-hairline/60 hover:text-ink"
        >
          {collapsed ? (
            <CaretDown size={14} weight="bold" />
          ) : (
            <CaretUp size={14} weight="bold" />
          )}
        </button>
      </div>

      {collapsed ? (
        <div className="lex-no-print mt-4 grid grid-cols-2 gap-4 mb-6">
          <div className="lex-card-enter lex-paper-surface flex items-center justify-between rounded border border-hairline px-4 py-3">
            <span className="font-mono text-xs uppercase leading-none tracking-widest text-muted">
              Clarity Score
            </span>
            <span className="font-mono text-sm font-medium text-ink">
              {hasMetrics ? clarityScore : "-"}
            </span>
          </div>
          <div className="lex-card-enter lex-paper-surface flex items-center justify-between rounded border border-hairline px-4 py-3">
            <span className="font-mono text-xs uppercase leading-none tracking-widest text-muted">
              Tone
            </span>
            <span className="truncate pl-3 font-mono text-sm font-medium text-ink">
              {toneResult ? toneResult.label : "N/A"}
            </span>
          </div>
        </div>
      ) : (
        <div
          className="lex-no-print mt-4 grid grid-cols-2 items-start gap-4 mb-6"
          onMouseEnter={() => setShowBreakdown(true)}
          onMouseLeave={() => setShowBreakdown(false)}
        >
          <div className="lex-card-enter lex-paper-surface flex h-full flex-col justify-between rounded border border-hairline p-6">
            <div className="flex flex-col">
              <div className="mb-4 flex items-center gap-1.5">
                <span className="font-mono text-xs uppercase leading-none tracking-widest text-muted">
                  Clarity Score
                </span>
                <span className="group relative inline-flex">
                  <Info size={13} weight="bold" className="-mt-px text-muted" />
                  <span className="lex-paper-surface pointer-events-none absolute left-0 top-5 z-10 w-60 rounded-md border border-hairline p-3 font-sans text-[11px] leading-relaxed text-muted opacity-0 shadow-sm transition-opacity duration-150 group-hover:opacity-100">
                    A readbility score from 0 to 100. It uses an error density
                    ratio, not a raw count: Clarity = 100 minus (active
                    suggestions divided by total word count, times 100, times a
                    severity weight of 12).
                  </span>
                </span>
              </div>
              <p className="font-serif text-4xl font-bold text-ink">
                {hasMetrics ? clarityScore : "-"}
              </p>
              {hasMetrics && clarityGrade && (
                <>
                  <p className="mt-2 block font-mono text-[10px] font-medium uppercase tracking-widest text-ink">
                    {clarityGrade}
                  </p>
                  {clarityDensity && (
                    <p className="mt-0.5 block font-mono text-[10px] lowercase tracking-widest text-muted">
                      {clarityDensity}
                    </p>
                  )}
                </>
              )}
              <div
                className={
                  "overflow-hidden transition-all duration-200 ease-out " +
                  (detailed ? "mt-3 max-h-60 opacity-100" : "max-h-0 opacity-0")
                }
              >
                <div className="rounded-md border border-hairline bg-canvas p-3 font-mono text-[10px] leading-relaxed text-muted">
                  <p className="mb-1 uppercase tracking-widest text-muted">
                    Issue Breakdown
                  </p>
                  <div className="flex items-center justify-between gap-2">
                    <span>Spelling Errors</span>
                    <span className="font-medium text-ink">
                      {grammarMatches.filter((m) => m.category === "Spelling").length}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span>Grammar Conflicts</span>
                    <span className="font-medium text-ink">
                      {grammarMatches.filter((m) => m.category === "Grammar").length}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span>Punctuation Marks</span>
                    <span className="font-medium text-ink">
                      {grammarMatches.filter((m) => m.category === "Punctuation").length}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span>Prose Style</span>
                    <span className="font-medium text-ink">
                      {grammarMatches.filter((m) => m.category === "Prose Style").length}
                    </span>
                  </div>
                  <div className="my-1 border-t border-hairline" />
                  <div className="flex items-center justify-between gap-2 font-medium text-ink">
                    <span>TOTAL DETECTED</span>
                    <span>{grammarMatches.length}</span>
                  </div>
                </div>
              </div>
            </div>
            <div className="mt-4 h-1 w-full overflow-hidden rounded-full bg-hairline">
              <div
                className="h-full bg-ink transition-all duration-500 ease-out"
                style={{ width: `${hasMetrics ? clarityScore : 0}%` }}
              />
            </div>
          </div>
          <div className="lex-card-enter lex-paper-surface flex h-full flex-col justify-between rounded border border-hairline p-6">
            <div className="flex flex-col">
              <div className="mb-2 flex items-center gap-1.5">
                <span className="font-mono text-xs uppercase leading-none tracking-widest text-muted">
                  Tone
                </span>
                <span className="group relative inline-flex">
                  <Info size={13} weight="bold" className="-mt-px text-muted" />
                  <span className="lex-paper-surface pointer-events-none absolute left-0 top-5 z-10 w-60 rounded-md border border-hairline p-3 font-sans text-[11px] leading-relaxed text-muted opacity-0 shadow-sm transition-opacity duration-150 group-hover:opacity-100">
                    Automatically detects the dominant tone of your text. It scans
                    for tone signals (formal transitions, pronouns, sentence
                    length) and scores alignment from 0 to 100. No server calls,
                    instant on every keystroke.
                  </span>
                </span>
              </div>
              <p className="font-serif text-4xl font-bold text-ink">
                {toneResult ? toneResult.label : "N/A"}
              </p>
              {toneResult ? (
                <div className="group mt-2">
                  <div className="font-mono text-[10px] uppercase tracking-widest">
                    <span className="text-sm font-medium text-ink">
                      {toneResult.score}% ALIGNMENT
                    </span>
                    <p className="mt-0.5 block text-muted">{toneResult.status}</p>
                  </div>
                  <div
                    className={
                      "overflow-hidden transition-all duration-200 ease-out " +
                      (detailed
                        ? "mt-3 max-h-96 opacity-100"
                        : "max-h-0 opacity-0")
                    }
                  >
                    <div className="rounded-md border border-hairline bg-canvas p-3 font-mono text-[10px] leading-relaxed text-muted">
                      <p className="mb-1 uppercase tracking-widest text-muted">
                        Tone Composition
                      </p>
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-medium text-ink">
                          {toneResult.label === "NEUTRAL / UNCLEAR"
                            ? toneResult.label
                            : `${toneResult.label} Signals`}
                        </span>
                        <span className="font-medium text-ink">
                          {toneResult.score}%
                        </span>
                      </div>
                      {toneResult.parts.map((part) => (
                        <div
                          key={part.label}
                          className="flex items-center justify-between gap-2"
                        >
                          <span className="truncate text-muted">
                            {part.label}
                          </span>
                          <span className="text-muted">{part.value}%</span>
                        </div>
                      ))}
                      <div className="my-1 border-t border-hairline" />
                      <div className="flex items-center justify-between gap-2 font-medium text-ink">
                        <span>TOTAL</span>
                        <span>
                          {toneResult.score +
                            toneResult.parts.reduce(
                              (sum, p) => sum + p.value,
                              0
                            )}
                          %
                        </span>
                      </div>
                    </div>
                    <ToneChart editor={editor} />
                  </div>
                </div>
              ) : (
                <p className="mt-2 font-mono text-[10px] uppercase tracking-widest text-muted">
                  No Tone Selected
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      <FormatToolbar editor={editor} onRequestLink={requestLink} onRequestMath={requestMath} />

      <SelectionBubbleMenu editor={editor} onExpress={onExpress} onExpand={onExpand} />

      <div
        ref={surroundRef}
        className="lex-scroll lex-editor-surround flex-1 overflow-auto rounded border border-hairline"
        data-typography-preset={typography.id}
        data-paper-texture={texture.id}
        data-editor-width={widthOption.id}
        data-reading-mode={readingMode}
        style={{
          "--lex-page-color": texture.pageColor,
          "--lex-surround-color": texture.surroundColor,
          "--lex-grain-opacity": String(texture.grainOpacity),
          "--lex-shadow-strength": String(texture.shadowStrength),
          "--lex-font-body": typography.bodyFontStack.join(", "),
          "--lex-font-heading": typography.headingFontStack.join(", "),
          "--lex-page-max-width": widthOption.maxWidth,
        }}
      >
        <div className="lex-page-wrapper">
          <EditorContent
            editor={editor}
            style={{ fontSize: `${fontSize}px`, lineHeight: lineSpacing }}
            className="flex-1 px-8 py-3 text-ink [&_.ProseMirror]:outline-none [&_.ProseMirror]:min-h-full"
          />
        </div>
      </div>

      {linkPopover && (
        <LinkPopover
          ref={linkPopoverRef}
          data={linkPopover}
          onOpen={() =>
            linkPopover.href && openExternalUrl(linkPopover.href)
          }
          onApply={applyLink}
          onRemove={removeLink}
          onClose={() => setLinkPopover(null)}
        />
      )}

      {mathEdit && (
        <MathPopover
          ref={mathPopoverRef}
          data={mathEdit}
          onApply={applyMath}
          onClose={closeMathEditor}
          onDelete={deleteMath}
        />
      )}
    </div>
  );
}

const LinkPopover = forwardRef(function LinkPopover(
  { data, onOpen, onApply, onRemove, onClose },
  ref,
) {
  const [value, setValue] = useState(data.href || "");
  const inputRef = useRef(null);

  useEffect(() => {
    if (inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, []);

  const style = {
    position: "fixed",
    top: data.rect.bottom + 6,
    left: data.rect.left,
    zIndex: 50,
  };

  return (
    <div
      ref={ref}
      style={style}
      className="lex-pop lex-paper-surface flex w-72 items-center gap-2 rounded-lg border border-hairline p-2 shadow-[0_2px_8px_rgba(0,0,0,0.04)]"
    >
      <input
        ref={inputRef}
        type="text"
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            onApply(value);
          } else if (event.key === "Escape") {
            event.preventDefault();
            onClose();
          }
        }}
        placeholder="https://example.com"
        aria-label="Link URL"
        className="min-w-0 flex-1 rounded border border-hairline bg-canvas px-2 py-1.5 font-sans text-xs text-ink outline-none focus:border-muted"
      />
      {data.href && (
        <button
          type="button"
          title="Open link"
          aria-label="Open link"
          onClick={onOpen}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded text-muted transition-colors hover:bg-hairline/60 hover:text-ink"
        >
          <ArrowSquareOut size={16} weight="bold" />
        </button>
      )}
      <button
        type="button"
        title="Save link"
        aria-label="Save link"
        onClick={() => onApply(value)}
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded text-muted transition-colors hover:bg-hairline/60 hover:text-ink"
      >
        <Pen size={16} weight="bold" />
      </button>
      <button
        type="button"
        title="Remove link"
        aria-label="Remove link"
        onClick={onRemove}
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded text-muted transition-colors hover:bg-pale-red hover:text-pale-red-text"
      >
        <LinkBreak size={16} weight="bold" />
      </button>
    </div>
  );
});

// Live LaTeX editor for inline/block math
const MathPopover = forwardRef(function MathPopover({ data, onApply, onClose, onDelete }, ref) {
  const [value, setValue] = useState(data.latex || "");
  const [popoverStyle, setPopoverStyle] = useState({ opacity: 0, position: "fixed", zIndex: 50 });
  const inputRef = useRef(null);
  const previewRef = useRef(null);

  useLayoutEffect(() => {
    if (!data?.rect) return;
    const popoverWidth = 320;
    const popoverHeight = 160;

    let top = data.rect.bottom + 6;
    let left = data.rect.left;

    if (top + popoverHeight > window.innerHeight - 16) {
      top = Math.max(16, data.rect.top - popoverHeight - 6);
    }

    if (left + popoverWidth > window.innerWidth - 16) {
      left = Math.max(16, window.innerWidth - popoverWidth - 16);
    }

    setPopoverStyle({
      position: "fixed",
      top: `${top}px`,
      left: `${left}px`,
      zIndex: 50,
      opacity: 1,
    });
  }, [data]);

  useEffect(() => {
    let raf2;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        const el = inputRef.current;
        if (el) {
          if (document.activeElement && document.activeElement !== el) {
            document.activeElement.blur();
          }
          el.focus();
          el.select();
        }
      });
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, []);

  const isTooLong = value.trim().length > MAX_LATEX_LENGTH;

  useEffect(() => {
    if (!previewRef.current) {
      return;
    }
    const latex = value.trim();
    if (!latex || latex.length > MAX_LATEX_LENGTH) {
      previewRef.current.replaceChildren();
      return;
    }
    try {
      katex.render(latex, previewRef.current, {
        ...SAFE_KATEX_OPTIONS,
        displayMode: data.kind === "block",
      });
    } catch {
      previewRef.current.textContent = latex;
    }
  }, [value, data.kind]);

  return (
    <div
      ref={ref}
      style={popoverStyle}
      className="lex-pop lex-paper-surface w-80 rounded-lg border border-hairline p-2 shadow-[0_2px_8px_rgba(0,0,0,0.04)]"
    >
      <input
        ref={inputRef}
        type="text"
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            onApply(value);
          } else if (event.key === "Escape") {
            event.preventDefault();
            onClose();
          }
        }}
        placeholder={data.kind === "block" ? "\\sum_{i=1}^{n} x_i" : "\\int_0^\\infty e^{-x^2} dx"}
        aria-label="Math expression (LaTeX)"
        className="mb-2 w-full rounded border border-hairline bg-canvas px-2 py-1.5 font-mono text-xs text-ink outline-none focus:border-muted"
      />
      {isTooLong && (
        <p role="alert" className="mb-2 font-sans text-[11px] text-pale-red-text">
          Formula is too long (max {MAX_LATEX_LENGTH.toLocaleString("en-US")} characters).
        </p>
      )}
      <div className="min-h-8 overflow-x-auto rounded border border-hairline bg-canvas px-3 py-2">
        <div ref={previewRef} className="flex justify-center text-ink" />
      </div>
      <div className="mt-2 flex items-center justify-end gap-1">
        <button
          type="button"
          title="Cancel"
          aria-label="Cancel"
          onClick={onClose}
          className="flex h-8 items-center rounded px-3 font-sans text-xs text-muted transition-colors hover:bg-hairline/60 hover:text-ink"
        >
          Cancel
        </button>
        <button
          type="button"
          title="Delete equation"
          aria-label="Delete equation"
          onClick={onDelete}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded text-muted transition-colors hover:bg-pale-red hover:text-pale-red-text"
        >
          <Trash size={16} weight="bold" />
        </button>
        <button
          type="button"
          title="Save equation"
          aria-label="Save equation"
          disabled={isTooLong}
          onClick={() => onApply(value)}
          className="flex h-8 items-center rounded bg-ink px-3 font-sans text-xs font-medium text-white transition-colors hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
        >
          Save
        </button>
      </div>
    </div>
  );
});
