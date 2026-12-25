import { describe, expect, it } from "vitest";
import {
  WORD_DIFF_LIMITS,
  alignWords,
  alignWordsWithStatus,
} from "../wordDiff.js";

describe("alignWords", () => {
  it("marks identical runs kept", () => {
    expect(alignWords("The road was dusty.", "The road was dusty.")).toEqual([
      { text: "The road was dusty.", kind: "kept" },
    ]);
  });

  it("marks pure additions added", () => {
    expect(alignWords("The road.", "The road. Birds sang.")).toEqual([
      { text: "The road.", kind: "kept" },
      { text: "Birds sang.", kind: "added" },
    ]);
  });

  it("marks removals removed", () => {
    expect(alignWords("The road was dusty.", "The road.")).toEqual([
      { text: "The road", kind: "kept" },
      { text: "was dusty.", kind: "removed" },
    ]);
  });

  it("aligns reworded spans as removed plus added", () => {
    const parts = alignWords("The colour is nice", "The color is nice");
    expect(parts).toEqual([
      { text: "The", kind: "kept" },
      { text: "colour", kind: "removed" },
      { text: "color", kind: "added" },
      { text: "is nice", kind: "kept" },
    ]);
  });

  it("returns empty for blank inputs", () => {
    expect(alignWords("", "")).toEqual([]);
    expect(alignWords("Hello.", "")).toEqual([{ text: "Hello.", kind: "removed" }]);
    expect(alignWords("", "Hello.")).toEqual([{ text: "Hello.", kind: "added" }]);
  });
});

describe("alignWordsWithStatus limits", () => {
  it("exports expected default caps", () => {
    expect(WORD_DIFF_LIMITS).toEqual({
      maxChars: 12_000,
      maxTokens: 600,
      maxCells: 360_000,
    });
  });

  it("falls back when either input exceeds maxChars before tokenizing", () => {
    const source = "a".repeat(WORD_DIFF_LIMITS.maxChars + 1);
    const result = "short replacement";
    const aligned = alignWordsWithStatus(source, result);
    expect(aligned.fallback).toBe(true);
    expect(aligned.reason).toBe("chars");
    expect(aligned.parts).toEqual([
      { kind: "removed", text: source },
      { kind: "added", text: result },
    ]);
    expect(alignWords(source, result)).toEqual(aligned.parts);
  });

  it("falls back when either input exceeds maxTokens", () => {
    const source = Array.from(
      { length: WORD_DIFF_LIMITS.maxTokens + 1 },
      (_, i) => `w${i}`,
    ).join(" ");
    const result = "summary text";
    const aligned = alignWordsWithStatus(source, result);
    expect(aligned.fallback).toBe(true);
    expect(aligned.reason).toBe("tokens");
    expect(aligned.parts).toEqual([
      { kind: "removed", text: source },
      { kind: "added", text: result },
    ]);
  });

  it("aligns inputs that stay within all caps", () => {
    const words = Array.from({ length: 120 }, (_, i) => `word${i}`);
    const source = words.join(" ");
    const result = [...words.slice(0, 60), "changed", ...words.slice(61)].join(" ");
    const aligned = alignWordsWithStatus(source, result);
    expect(aligned.fallback).toBe(false);
    expect(aligned.reason).toBe(null);
    expect(aligned.parts.some((p) => p.kind === "removed" && p.text === "word60")).toBe(true);
    expect(aligned.parts.some((p) => p.kind === "added" && p.text === "changed")).toBe(true);
  });

  it("omits empty side in fallback parts", () => {
    const huge = "x".repeat(WORD_DIFF_LIMITS.maxChars + 5);
    expect(alignWordsWithStatus(huge, "")).toEqual({
      parts: [{ kind: "removed", text: huge }],
      fallback: true,
      reason: "chars",
    });
    expect(alignWordsWithStatus("", huge)).toEqual({
      parts: [{ kind: "added", text: huge }],
      fallback: true,
      reason: "chars",
    });
  });

  it("aligns at the exact maxTokens boundary without falling back", () => {
    const source = Array.from({ length: WORD_DIFF_LIMITS.maxTokens }, () => "ok").join(" ");
    const result = Array.from({ length: WORD_DIFF_LIMITS.maxTokens }, () => "ok").join(" ");
    const aligned = alignWordsWithStatus(source, result);
    expect(aligned.fallback).toBe(false);
    expect(aligned.reason).toBe(null);
    expect(aligned.parts).toEqual([{ kind: "kept", text: source }]);
  });
});
