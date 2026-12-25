// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { Editor as TiptapEditor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import katex from "katex";
import Editor from "../Editor.jsx";
import {
  BlockMath,
  InlineMathWithDollar,
  MAX_LATEX_LENGTH,
  SAFE_KATEX_OPTIONS,
} from "../mathematicsWithInputRules.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const activeCleanups = [];

afterEach(async () => {
  vi.restoreAllMocks();
  while (activeCleanups.length > 0) {
    const cleanup = activeCleanups.pop();
    await cleanup();
  }
});

function createMathEditor(content = "<p>Hello</p>", onClick = vi.fn()) {
  const editor = new TiptapEditor({
    extensions: [
      StarterKit.configure({ codeBlock: false }),
      InlineMathWithDollar.configure({
        katexOptions: SAFE_KATEX_OPTIONS,
        onClick: (node, pos) => onClick("inline", node, pos),
      }),
      BlockMath.configure({
        katexOptions: SAFE_KATEX_OPTIONS,
        onClick: (node, pos) => onClick("block", node, pos),
      }),
    ],
    content,
  });
  activeCleanups.push(async () => editor.destroy());
  return editor;
}

async function mountEditorView(editor) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <Editor
        editor={editor}
        fontSize={16}
        lineSpacing={1.5}
        editorWidth="standard"
        typographyPreset="default"
        paperTexture="white"
        readingMode="normal"
        clarityScore={95}
        clarityGrade="A"
        clarityDensity="0 issues"
        grammarMatches={[]}
        emptyDoc={false}
        proofreadActive={false}
        toneResult={null}
      />,
    );
  });
  activeCleanups.push(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });
  return container;
}

function setInputValue(input, nextValue) {
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  ).set;
  setter.call(input, nextValue);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("KaTeX caps and guards", () => {
  it("exports finite safe KaTeX limits", () => {
    expect(MAX_LATEX_LENGTH).toBe(2_000);
    expect(SAFE_KATEX_OPTIONS).toMatchObject({
      throwOnError: false,
      errorColor: "#9f2f2d",
      maxSize: 20,
      maxExpand: 500,
    });
    expect(Number.isFinite(SAFE_KATEX_OPTIONS.maxSize)).toBe(true);
    expect(Number.isFinite(SAFE_KATEX_OPTIONS.maxExpand)).toBe(true);
  });

  it("passes finite maxSize and maxExpand in MathPopover preview and caps \\rule size", async () => {
    const editor = createMathEditor('<p><span data-type="inline-math" data-latex="x"></span></p>');
    const container = await mountEditorView(editor);
    const spy = vi.spyOn(katex, "render");

    await act(async () => {
      window.dispatchEvent(
        new CustomEvent("lex:edit-math", {
          detail: { kind: "inline", pos: 1, latex: "\\rule{500em}{500em}" },
        }),
      );
    });

    expect(spy).toHaveBeenCalled();
    const lastOptions = spy.mock.calls[spy.mock.calls.length - 1][2];
    expect(lastOptions.maxSize).toBe(20);
    expect(lastOptions.maxExpand).toBe(500);
    expect(lastOptions.displayMode).toBe(false);

    const katexRule = container.querySelector(".katex-html .katex-rule");
    expect(katexRule).not.toBe(null);
    const ruleStyle = katexRule.getAttribute("style") || "";
    expect(ruleStyle).not.toContain("500em");
    expect(ruleStyle).toContain("20em");
  });

  it("blocks preview rendering and saving when formula exceeds MAX_LATEX_LENGTH", async () => {
    const editor = createMathEditor('<p><span data-type="inline-math" data-latex="x"></span></p>');
    const container = await mountEditorView(editor);
    const spy = vi.spyOn(katex, "render");

    await act(async () => {
      window.dispatchEvent(
        new CustomEvent("lex:edit-math", {
          detail: { kind: "inline", pos: 1, latex: "x" },
        }),
      );
    });
    spy.mockClear();

    const input = container.querySelector('input[aria-label="Math expression (LaTeX)"]');
    const saveButton = container.querySelector('button[aria-label="Save equation"]');
    const oversized = "a".repeat(MAX_LATEX_LENGTH + 1);

    await act(async () => {
      setInputValue(input, oversized);
    });

    expect(spy).not.toHaveBeenCalled();
    expect(saveButton.disabled).toBe(true);
    const alert = container.querySelector('[role="alert"]');
    expect(alert).not.toBe(null);
    expect(alert.textContent).toContain("2,000");

    await act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(editor.state.doc.nodeAt(1)?.attrs.latex).toBe("x");
  });

  it("falls back in InlineMath and BlockMath node views for oversized latex on load and update", () => {
    const oversized = "x".repeat(MAX_LATEX_LENGTH + 10);
    const onClick = vi.fn();
    const spy = vi.spyOn(katex, "render");
    const editor = createMathEditor(
      `<p><span data-type="inline-math" data-latex="${oversized}"></span></p>` +
        `<div data-type="block-math" data-latex="${oversized}"></div>`,
      onClick,
    );

    expect(spy).not.toHaveBeenCalled();
    const inlineEl = editor.view.dom.querySelector('[data-type="inline-math"]');
    const blockEl = editor.view.dom.querySelector('[data-type="block-math"]');
    expect(inlineEl.textContent).toContain("Equation too long");
    expect(blockEl.textContent).toContain("Equation too long");

    inlineEl.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(onClick).toHaveBeenCalledTimes(1);

    // Updating a normal math node to an oversized formula must switch to the fallback view.
    editor.commands.setContent('<p><span data-type="inline-math" data-latex="x+1"></span></p>');
    spy.mockClear();
    editor.commands.updateInlineMath({ latex: oversized, pos: 1 });
    expect(spy).not.toHaveBeenCalled();
    const updatedInlineEl = editor.view.dom.querySelector('[data-type="inline-math"]');
    expect(updatedInlineEl.textContent).toContain("Equation too long");
  });

  it("ignores $...$ input rule matches exceeding MAX_LATEX_LENGTH", () => {
    const editor = createMathEditor("<p></p>");
    const oversized = "z".repeat(MAX_LATEX_LENGTH + 1);
    const inputRules = InlineMathWithDollar.config.addInputRules.call({
      name: "inlineMath",
      type: editor.schema.nodes.inlineMath,
      options: {},
      parent: () => [],
    });
    const dollarRule = inputRules[0];
    const match = dollarRule.find.exec(`$${oversized}$`);
    const replaceWith = vi.fn();
    dollarRule.handler({
      state: { tr: { replaceWith } },
      range: { from: 1, to: oversized.length + 3 },
      match,
    });
    expect(replaceWith).not.toHaveBeenCalled();
  });
});
