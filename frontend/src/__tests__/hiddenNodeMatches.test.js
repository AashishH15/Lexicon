// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { buildTextWithMap } from "../grammarHighlight.js";
import { spansHiddenNode } from "../grammarMatches.js";
import { deepEditsToMatches } from "../deepProofread.js";
import { BlockMath, InlineMathWithDollar } from "../mathematicsWithInputRules.js";

const MATH = '<span data-type="inline-math" data-latex="E = mc^2"></span>';

let editor;

function snapshotOf(html) {
  editor = new Editor({
    extensions: [StarterKit, InlineMathWithDollar, BlockMath],
    content: html,
  });
  return buildTextWithMap(editor.state.doc);
}

function spanOf({ text }, needle) {
  const offset = text.indexOf(needle);
  expect(offset).toBeGreaterThanOrEqual(0);
  return { offset, length: needle.length };
}

afterEach(() => {
  editor?.destroy();
  editor = null;
});

describe("spansHiddenNode", () => {
  it("flags a span with an inline equation inside it", () => {
    const snapshot = snapshotOf(`<p>The law is ${MATH}, and more.</p>`);
    expect(snapshot.text).toBe("The law is , and more.");
    expect(spansHiddenNode(snapshot.map, spanOf(snapshot, " ,"))).toBe(true);
  });

  it("accepts spans that only touch an equation", () => {
    const snapshot = snapshotOf(`<p>The law is ${MATH}, and more.</p>`);
    expect(spansHiddenNode(snapshot.map, spanOf(snapshot, "is "))).toBe(false);
    expect(spansHiddenNode(snapshot.map, spanOf(snapshot, ", and"))).toBe(false);
  });

  it("accepts spans of one character or less", () => {
    const snapshot = snapshotOf(`<p>a${MATH}b</p>`);
    expect(spansHiddenNode(snapshot.map, { offset: 0, length: 1 })).toBe(false);
    expect(spansHiddenNode(snapshot.map, { offset: 1, length: 1 })).toBe(false);
    expect(spansHiddenNode(snapshot.map, { offset: 1, length: 0 })).toBe(false);
  });

  it("accepts spans that cross bold and italic marks", () => {
    const snapshot = snapshotOf("<p>They <strong>is</strong> <em>going</em> home.</p>");
    expect(spansHiddenNode(snapshot.map, spanOf(snapshot, "They is going home"))).toBe(false);
  });

  it("accepts currency text", () => {
    const snapshot = snapshotOf("<p>It costs $5 and $10 today.</p>");
    expect(snapshot.text).toBe("It costs $5 and $10 today.");
    expect(spansHiddenNode(snapshot.map, spanOf(snapshot, "$5 and $10"))).toBe(false);
  });
});

describe("deepEditsToMatches with hidden nodes", () => {
  it("drops an edit that would replace an inline equation", () => {
    const snapshot = snapshotOf(`<p>The law is ${MATH} and it are old.</p>`);
    const edit = (source) => ({
      index: snapshot.text.indexOf(source),
      source,
      replacement: "x",
    });
    const { matches, dropped } = deepEditsToMatches({
      edits: [edit("law is  and"), edit("it are old")],
      chunk: { textStart: 0 },
      snapshot,
      startId: 0,
    });
    expect(matches.map((m) => m.original)).toEqual(["it are old"]);
    expect(dropped).toBe(1);
  });
});
