// @vitest-environment jsdom
import { describe, expect, it, beforeEach, afterEach } from "vitest";
import React from "react";
import { createRoot } from "react-dom/client";
import { act } from "react";
import { useEditor, EditorContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { closeHistory } from "@tiptap/pm/history";
import {
  ContinueGhost,
  acceptContinueSuggestion,
  clearContinueSuggestion,
  continueGhostKey,
  restoreContinueSuggestion,
  shouldAcceptGhostTab,
} from "../continueGhost.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let container;
let root;
const editorRef = { current: null };

function Harness({ content }) {
  const editor = useEditor({
    extensions: [StarterKit, ContinueGhost],
    content,
  });
  editorRef.current = editor;
  if (!editor) {
    return null;
  }
  return <EditorContent editor={editor} />;
}

async function mountEditor(content) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  editorRef.current = null;
  await act(async () => {
    root.render(<Harness content={content} />);
  });
  expect(editorRef.current).not.toBe(null);
  return editorRef.current;
}

function endPos(editor) {
  return editor.state.doc.content.size - 1;
}

function ghostEl(editor) {
  return editor.view.dom.querySelector(".lex-continue-ghost");
}

function pressKey(editor, key) {
  editor.view.dom.dispatchEvent(
    new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
  );
}

beforeEach(() => {});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
});

describe("ContinueGhost suggestion", () => {
  it("shows ghost text at the cursor", async () => {
    const editor = await mountEditor("<p>Hello</p>");
    await act(async () => {
      editor.commands.setContinueSuggestion({ pos: endPos(editor), text: " world" });
    });
    const ghost = ghostEl(editor);
    expect(ghost?.querySelector(".lex-continue-text")?.textContent).toBe(
      " world",
    );
    expect(editor.getText()).toBe("Hello");
  });

  it("labels the hint with an arrow icon", async () => {
    const editor = await mountEditor("<p>Hello</p>");
    await act(async () => {
      editor.commands.setContinueSuggestion({ pos: endPos(editor), text: " world" });
    });
    const hint = ghostEl(editor)?.querySelector(".lex-continue-hint");
    expect(hint).not.toBe(null);
    expect(hint.querySelector("svg")).not.toBe(null);
    expect(hint.textContent).toContain("Tab to accept");
  });

  it("accepts the suggestion on Tab as one edit", async () => {
    const editor = await mountEditor("<p>Hello</p>");
    await act(async () => {
      editor.commands.setContinueSuggestion({ pos: endPos(editor), text: " world" });
    });
    await act(async () => {
      pressKey(editor, "Tab");
    });
    expect(editor.getText()).toBe("Hello world");
    expect(ghostEl(editor)).toBe(null);
  });

  it("clears without inserting on Escape", async () => {
    const editor = await mountEditor("<p>Hello</p>");
    await act(async () => {
      editor.commands.setContinueSuggestion({ pos: endPos(editor), text: " world" });
    });
    await act(async () => {
      pressKey(editor, "Escape");
    });
    expect(editor.getText()).toBe("Hello");
    expect(ghostEl(editor)).toBe(null);
  });

  it("clears when the user types instead", async () => {
    const editor = await mountEditor("<p>Hello</p>");
    await act(async () => {
      editor.commands.setContinueSuggestion({ pos: endPos(editor), text: " world" });
    });
    await act(async () => {
      editor.commands.insertContent("!");
    });
    expect(ghostEl(editor)).toBe(null);
  });

  it("clears on demand", async () => {
    const editor = await mountEditor("<p>Hello</p>");
    await act(async () => {
      editor.commands.setContinueSuggestion({ pos: endPos(editor), text: " world" });
    });
    expect(ghostEl(editor)).not.toBe(null);
    await act(async () => {
      editor.commands.clearContinueSuggestion();
    });
    expect(ghostEl(editor)).toBe(null);
  });

  it("tags clear, escape, and accept transactions with their reason", async () => {
    const editor = await mountEditor("<p>Hello</p>");
    const metas = [];
    const record = ({ transaction }) => {
      const meta = transaction.getMeta(continueGhostKey);
      if (meta) metas.push(meta);
    };
    editor.on("transaction", record);

    await act(async () => {
      editor.commands.setContinueSuggestion({ pos: endPos(editor), text: " world" });
      clearContinueSuggestion(editor.view);
    });
    expect(metas.at(-1)).toEqual({ clear: true, reason: "manual" });

    await act(async () => {
      editor.commands.setContinueSuggestion({ pos: endPos(editor), text: " world" });
      pressKey(editor, "Escape");
    });
    expect(metas.at(-1)).toEqual({ clear: true, reason: "escape" });

    await act(async () => {
      editor.commands.setContinueSuggestion({ pos: endPos(editor), text: " world" });
      acceptContinueSuggestion(editor.view);
    });
    expect(metas.at(-1)).toEqual({ clear: true, reason: "accept" });
    expect(editor.getText()).toBe("Hello world");

    editor.off("transaction", record);
  });

  it("restores a dismissed ghost and caret atomically without polluting undo history", async () => {
    const editor = await mountEditor("<p>Hello</p>");
    await act(async () => {
      editor.commands.insertContentAt(endPos(editor), "!");
      editor.view.dispatch(closeHistory(editor.state.tr));
    });
    const originalPos = endPos(editor);
    await act(async () => {
      editor.commands.setContinueSuggestion({ pos: originalPos, text: " world" });
    });
    await act(async () => {
      editor.commands.setTextSelection(1);
    });
    expect(ghostEl(editor)).toBe(null);
    expect(editor.state.selection.from).toBe(1);

    await act(async () => {
      const restored = restoreContinueSuggestion(editor.view, {
        pos: originalPos,
        text: " world",
      });
      expect(restored).toBe(true);
    });
    expect(editor.state.selection.from).toBe(originalPos);
    expect(ghostEl(editor)?.querySelector(".lex-continue-text")?.textContent).toBe(
      " world",
    );

    await act(async () => {
      pressKey(editor, "Tab");
    });
    expect(editor.getText()).toBe("Hello! world");
    expect(ghostEl(editor)).toBe(null);

    await act(async () => {
      editor.commands.undo();
    });
    expect(editor.getText()).toBe("Hello!");
    expect(ghostEl(editor)).toBe(null);
  });

  it("clamps restored positions safely inside the document", async () => {
    const editor = await mountEditor("<p>Hi</p>");
    await act(async () => {
      expect(
        restoreContinueSuggestion(editor.view, { pos: 999, text: " there" }),
      ).toBe(true);
    });
    expect(editor.state.selection.from).toBe(endPos(editor));
    expect(ghostEl(editor)?.querySelector(".lex-continue-text")?.textContent).toBe(
      " there",
    );
    await act(async () => {
      expect(
        restoreContinueSuggestion(editor.view, { pos: 0, text: "!" }),
      ).toBe(true);
    });
    expect(editor.state.selection.from).toBe(1);
  });

  it("does not record a click dismissal in ProseMirror undo history", async () => {
    const editor = await mountEditor("<p></p>");
    await act(async () => {
      editor.commands.insertContent("Draft");
    });
    await act(async () => {
      editor.commands.setContinueSuggestion({ pos: endPos(editor), text: " more" });
    });
    await act(async () => {
      editor.commands.setTextSelection(1);
    });
    expect(ghostEl(editor)).toBe(null);

    await act(async () => {
      editor.commands.undo();
    });
    expect(editor.getText()).toBe("");
    expect(ghostEl(editor)).toBe(null);
  });

  it("restores into the preceding textblock when pos is next to an atom block (hr)", async () => {
    const editor = await mountEditor("<p>Before</p><hr><p>After</p>");
    const beforeEndPos = 7; // end of "Before" inside the first <p>
    const hrEndPos = 9; // doc boundary right after <hr>
    expect(editor.state.doc.resolve(hrEndPos).parent.isTextblock).toBe(false);

    await act(async () => {
      expect(
        restoreContinueSuggestion(editor.view, {
          pos: hrEndPos,
          text: " inline",
        }),
      ).toBe(true);
    });
    expect(editor.state.selection.constructor.name).toBe("TextSelection");
    expect(editor.state.selection.from).toBe(beforeEndPos);

    await act(async () => {
      pressKey(editor, "Tab");
    });
    expect(editor.getHTML()).toBe("<p>Before inline</p><hr><p>After</p>");
  });

  it("handles Escape by returning true when a ghost is active and false otherwise", async () => {
    const editor = await mountEditor("<p>Hello</p>");
    const plugin = editor.state.plugins.find(
      (p) => p.spec.key === continueGhostKey,
    );
    const makeEscEvent = () =>
      new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      });

    expect(plugin.props.handleKeyDown(editor.view, makeEscEvent())).toBe(false);

    await act(async () => {
      editor.commands.setContinueSuggestion({
        pos: endPos(editor),
        text: " world",
      });
    });
    let handled;
    await act(async () => {
      handled = plugin.props.handleKeyDown(editor.view, makeEscEvent());
    });
    expect(handled).toBe(true);
    expect(ghostEl(editor)).toBe(null);
    expect(plugin.props.handleKeyDown(editor.view, makeEscEvent())).toBe(false);
  });

  it("inserts a leading space after terminal punctuation and accepts as one undoable edit", async () => {
    const editor = await mountEditor("<p>Local LLMs.</p>");
    for (const ending of [".", "!", "?"]) {
      await act(async () => {
        editor.commands.setContent(`<p>Local LLMs${ending}</p>`);
        editor.commands.setContinueSuggestion({
          pos: endPos(editor),
          text: "I was testing this.",
        });
      });
      expect(
        ghostEl(editor)?.querySelector(".lex-continue-text")?.textContent,
      ).toBe(" I was testing this.");

      await act(async () => {
        pressKey(editor, "Tab");
      });
      expect(editor.getText()).toBe(`Local LLMs${ending} I was testing this.`);

      await act(async () => {
        editor.commands.undo();
      });
      expect(editor.getText()).toBe(`Local LLMs${ending}`);
    }
  });

  it("inserts a leading space after a straight single quote", async () => {
    const editor = await mountEditor("<p>He said 'hi'</p>");
    await act(async () => {
      editor.commands.setContinueSuggestion({
        pos: endPos(editor),
        text: "Then he left.",
      });
    });
    expect(
      ghostEl(editor)?.querySelector(".lex-continue-text")?.textContent,
    ).toBe(" Then he left.");
  });

  it("does not merge accepted ghost text with typing inside the 500ms undo group", async () => {
    const editor = await mountEditor("<p></p>");
    await act(async () => {
      editor.commands.insertContent("Draft.");
      editor.commands.setContinueSuggestion({
        pos: endPos(editor),
        text: "More text.",
      });
      acceptContinueSuggestion(editor.view);
    });
    expect(editor.getText()).toBe("Draft. More text.");

    await act(async () => {
      editor.commands.undo();
    });
    expect(editor.getText()).toBe("Draft.");
  });

  it("does not add extra spaces when whitespace, punctuation, digits, or non-terminal text abut the cursor", async () => {
    const editor = await mountEditor("<p>Local LLMs.</p>");
    const cases = [
      { html: "<p>Local LLMs.</p>", text: " I was here.", expected: " I was here." },
      { html: "<p>hel</p>", text: "lo", expected: "lo" },
      { html: "<p>Local LLMs.</p>", text: ", more", expected: ", more" },
      { html: "<p>3.</p>", text: "14", expected: "14" },
      { html: "<p></p>", text: "Start", expected: "Start" },
    ];
    for (const testCase of cases) {
      await act(async () => {
        editor.commands.setContent(testCase.html);
        editor.commands.setContinueSuggestion({
          pos: endPos(editor),
          text: testCase.text,
        });
      });
      expect(
        ghostEl(editor)?.querySelector(".lex-continue-text")?.textContent,
      ).toBe(testCase.expected);
    }
  });

  it("preserves a single leading space when restoring after Escape", async () => {
    const editor = await mountEditor("<p>Local LLMs.</p>");
    const pos = endPos(editor);
    await act(async () => {
      editor.commands.setContinueSuggestion({ pos, text: "I was here." });
    });
    expect(
      ghostEl(editor)?.querySelector(".lex-continue-text")?.textContent,
    ).toBe(" I was here.");
    await act(async () => {
      pressKey(editor, "Escape");
    });
    await act(async () => {
      restoreContinueSuggestion(editor.view, { pos, text: "I was here." });
    });
    expect(
      ghostEl(editor)?.querySelector(".lex-continue-text")?.textContent,
    ).toBe(" I was here.");
    await act(async () => {
      restoreContinueSuggestion(editor.view, { pos, text: " I was here." });
    });
    expect(
      ghostEl(editor)?.querySelector(".lex-continue-text")?.textContent,
    ).toBe(" I was here.");
  });
});

describe("shouldAcceptGhostTab", () => {
  function tabEvent(overrides = {}) {
    return {
      key: "Tab",
      shiftKey: false,
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      ...overrides,
    };
  }

  it("takes bare Tab only while a ghost is shown", async () => {
    const editor = await mountEditor("<p>Hello</p>");
    expect(shouldAcceptGhostTab(editor.view, tabEvent())).toBe(false);
    await act(async () => {
      editor.commands.setContinueSuggestion({ pos: endPos(editor), text: " world" });
    });
    expect(shouldAcceptGhostTab(editor.view, tabEvent())).toBe(true);
  });

  it("leaves modified Tab alone", async () => {
    const editor = await mountEditor("<p>Hello</p>");
    await act(async () => {
      editor.commands.setContinueSuggestion({ pos: endPos(editor), text: " world" });
    });
    expect(
      shouldAcceptGhostTab(editor.view, tabEvent({ shiftKey: true })),
    ).toBe(false);
    expect(
      shouldAcceptGhostTab(editor.view, tabEvent({ ctrlKey: true })),
    ).toBe(false);
    expect(shouldAcceptGhostTab(editor.view, tabEvent({ key: "a" }))).toBe(
      false,
    );
  });
});
