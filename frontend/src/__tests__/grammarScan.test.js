import { describe, expect, it } from "vitest";
import { GrammarCache } from "../grammarCache.js";
import {
  DEFAULT_MAX_CORE_CHARS,
  DEFAULT_MAX_TOTAL_CHARS,
  DEFAULT_MAX_WINDOWS,
  buildGrammarWindows,
  createLatestWinsCoordinator,
  filterWindowMatches,
  scanGrammarWindows,
  splitGrammarCores,
} from "../grammarScan.js";

function matchAt(offset, length, id = "TEST_RULE") {
  return {
    offset,
    length,
    message: "Test match",
    replacements: ["replacement"],
    rule: { id, description: "Test rule" },
  };
}

describe("buildGrammarWindows", () => {
  it("covers every non-empty core with neighboring context", () => {
    const text = "alpha\nbeta\ngamma";
    const windows = buildGrammarWindows(text, {
      contextParagraphs: 1,
      maxContextChars: 100,
    });

    expect(windows).toHaveLength(3);
    expect(windows.map((window) => text.slice(window.coreStart, window.coreEnd))).toEqual([
      "alpha",
      "beta",
      "gamma",
    ]);
    expect(windows[0].requestText).toBe("alpha\nbeta");
    expect(windows[1].requestText).toBe("alpha\nbeta\ngamma");
    expect(windows[2].requestText).toBe("beta\ngamma");
    expect(windows[1].coreOffset).toBe("alpha\n".length);
    expect(windows[1].coreLength).toBe("beta".length);
  });

  it("keeps context bounded without truncating the target core", () => {
    const text = `${"left context ".repeat(20)}\ncore paragraph\n${"right context ".repeat(20)}`;
    const windows = buildGrammarWindows(text, {
      contextParagraphs: 1,
      maxContextChars: 12,
    });
    const core = windows.find(
      (window) => text.slice(window.coreStart, window.coreEnd) === "core paragraph",
    );

    expect(core).toBeDefined();
    expect(core.requestText.slice(core.coreOffset, core.coreOffset + core.coreLength)).toBe(
      "core paragraph",
    );
    expect(core.coreStart - core.requestStart).toBeLessThanOrEqual(12);
    expect(core.requestEnd - core.coreEnd).toBeLessThanOrEqual(12);
  });

  it("ignores empty blocks as scan targets while preserving their separators", () => {
    const text = "first\n\nthird";
    const windows = buildGrammarWindows(text, {
      contextParagraphs: 1,
      maxContextChars: 100,
    });

    expect(windows).toHaveLength(2);
    expect(windows[1].requestText).toBe("first\n\nthird");
    expect(text.slice(windows[1].coreStart, windows[1].coreEnd)).toBe("third");
  });
});

describe("filterWindowMatches", () => {
  it("rebases only matches owned by the target core", () => {
    const text = "before\ncore text\nafter";
    const window = buildGrammarWindows(text, {
      contextParagraphs: 1,
      maxContextChars: 100,
    }).find((item) => text.slice(item.coreStart, item.coreEnd) === "core text");
    const validOffset = window.requestText.indexOf("core");

    const matches = filterWindowMatches(text, window, [
      matchAt(validOffset, 4, "VALID"),
      matchAt(0, 6, "CONTEXT"),
      matchAt(window.coreOffset - 1, 3, "CROSSING"),
      matchAt(window.coreOffset, 0, "ZERO_LENGTH"),
      matchAt(window.coreOffset + window.coreLength, 1, "AFTER_CORE"),
    ]);

    expect(matches).toHaveLength(1);
    expect(matches[0]).toMatchObject({
      offset: text.indexOf("core"),
      length: 4,
      rule: { id: "VALID" },
    });
  });

  it("rejects newline-spanning and malformed matches and deduplicates matches", () => {
    const text = "before\ncore text\nafter";
    const window = buildGrammarWindows(text, {
      contextParagraphs: 1,
      maxContextChars: 100,
    }).find((item) => text.slice(item.coreStart, item.coreEnd) === "core text");
    const validOffset = window.requestText.indexOf("core");

    const matches = filterWindowMatches(text, window, [
      matchAt(validOffset, 4, "VALID"),
      matchAt(validOffset, 4, "VALID"),
      matchAt(window.coreOffset - 1, 2, "NEWLINE"),
      { offset: "invalid", length: 2, rule: { id: "MALFORMED" } },
      matchAt(window.requestText.length + 1, 2, "OUTSIDE"),
    ]);

    expect(matches).toHaveLength(1);
    expect(matches[0].rule.id).toBe("VALID");
  });

  it("rebases offsets correctly when an earlier core contains emoji", () => {
    const text = "😀 intro\ncore text";
    const window = buildGrammarWindows(text, {
      contextParagraphs: 1,
      maxContextChars: 100,
    }).find((item) => text.slice(item.coreStart, item.coreEnd) === "core text");
    const localOffset = window.requestText.indexOf("core");

    const matches = filterWindowMatches(
      text,
      window,
      [matchAt(localOffset, 4, "EMOJI_OFFSET")],
    );

    expect(matches[0].offset).toBe(text.indexOf("core"));
    expect(text.slice(matches[0].offset, matches[0].offset + 4)).toBe("core");
  });
});

describe("scanGrammarWindows", () => {
  it("adds context-sensitive matches once at their global document offset", async () => {
    const text = "intro\nThe list of items\nAre on the table.\noutro";
    const cache = new GrammarCache();
    const requests = [];
    const result = await scanGrammarWindows({
      text,
      language: "en-US",
      ignore: [],
      cache,
      checkGrammar: async (requestText) => {
        requests.push(requestText);
        const offset = requestText.indexOf("Are");
        return offset < 0 ? [] : [matchAt(offset, 3, "AGREEMENT_SENT_START")];
      },
    });

    expect(requests).toHaveLength(4);
    expect(result.matches).toHaveLength(1);
    expect(result.matches[0]).toMatchObject({
      offset: text.indexOf("Are"),
      length: 3,
      rule: { id: "AGREEMENT_SENT_START" },
    });
  });

  it("reuses unchanged windows and rescans windows whose context changed", async () => {
    const cache = new GrammarCache();
    const requests = [];
    const checkGrammar = async (requestText) => {
      requests.push(requestText);
      return [];
    };
    const options = {
      language: "en-US",
      ignore: [],
      cache,
      checkGrammar,
    };

    await scanGrammarWindows({ ...options, text: "first\nsecond\nthird\nfourth" });
    await scanGrammarWindows({ ...options, text: "changed\nsecond\nthird\nfourth" });

    expect(requests).toHaveLength(6);
    expect(requests.slice(4)).toEqual([
      "changed\nsecond",
      "changed\nsecond\nthird",
    ]);
  });

  it("supports cancellation through the caller's signal", async () => {
    const controller = new AbortController();
    controller.abort();

    await expect(
      scanGrammarWindows({
        text: "one\ntwo",
        language: "en-US",
        ignore: [],
        cache: new GrammarCache(),
        signal: controller.signal,
        checkGrammar: async () => [],
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
  });
});

describe("scanGrammarStats", () => {
  function scanOptions(overrides = {}) {
    return {
      language: "en-US",
      ignore: [],
      cache: new GrammarCache(),
      checkGrammar: async () => [],
      ...overrides,
    };
  }

  it("reports totals and per-window entries for a cold scan", async () => {
    const calls = [];
    const result = await scanGrammarWindows({
      ...scanOptions(),
      text: "first\nsecond\nthird",
      checkGrammar: async (requestText) => {
        calls.push(requestText);
        return [];
      },
    });

    expect(result.stats.windowCount).toBe(3);
    expect(result.stats.requestCount).toBe(3);
    expect(result.stats.requestCount).toBe(calls.length);
    expect(result.stats.cacheHits).toBe(0);
    expect(result.stats.cacheMisses).toBe(3);
    expect(result.stats.totalMs).toBeGreaterThanOrEqual(0);
    expect(result.stats.requestMs).toBeGreaterThanOrEqual(0);
    expect(result.stats.matchCount).toBe(result.matches.length);
    expect(result.stats.perWindow).toHaveLength(3);
    expect(result.stats.perWindow.map((entry) => entry.coreIndex)).toEqual([0, 1, 2]);
    for (const entry of result.stats.perWindow) {
      expect(entry.cacheHit).toBe(false);
      expect(entry.ms).toBeGreaterThanOrEqual(0);
      expect(entry.requestChars).toBeGreaterThan(0);
    }
  });

  it("reports hits when nothing changed", async () => {
    const cache = new GrammarCache();
    let calls = 0;
    const options = scanOptions({
      cache,
      checkGrammar: async () => {
        calls += 1;
        return [];
      },
    });
    await scanGrammarWindows({ ...options, text: "first\nsecond\nthird" });
    const result = await scanGrammarWindows({ ...options, text: "first\nsecond\nthird" });

    expect(calls).toBe(3);
    expect(result.stats.requestCount).toBe(0);
    expect(result.stats.cacheHits).toBe(3);
    expect(result.stats.cacheMisses).toBe(0);
  });

  it("counts only rescanned windows as misses after an edit", async () => {
    const cache = new GrammarCache();
    const options = scanOptions({ cache, checkGrammar: async () => [] });
    await scanGrammarWindows({ ...options, text: "first\nsecond\nthird" });
    const result = await scanGrammarWindows({ ...options, text: "changed\nsecond\nthird" });

    expect(result.stats.requestCount).toBe(2);
    expect(result.stats.cacheHits).toBe(1);
    expect(result.stats.cacheMisses).toBe(2);
  });

  it("treats every window as a miss without a cache", async () => {
    const result = await scanGrammarWindows({
      ...scanOptions({ cache: null }),
      text: "first\nsecond",
    });

    expect(result.stats.cacheHits).toBe(0);
    expect(result.stats.cacheMisses).toBe(2);
  });
});

describe("createLatestWinsCoordinator", () => {
  it("aborts and invalidates an older run when a newer run starts", () => {
    const coordinator = createLatestWinsCoordinator();
    const first = coordinator.start();
    const second = coordinator.start();

    expect(first.signal.aborted).toBe(true);
    expect(first.isCurrent()).toBe(false);
    expect(second.signal.aborted).toBe(false);
    expect(second.isCurrent()).toBe(true);

    coordinator.invalidate();
    expect(second.signal.aborted).toBe(true);
    expect(second.isCurrent()).toBe(false);
  });
});

describe("grammar scan defensive caps", () => {
  it("exports expected default scan limits", () => {
    expect(DEFAULT_MAX_TOTAL_CHARS).toBe(200_000);
    expect(DEFAULT_MAX_CORE_CHARS).toBe(4_000);
    expect(DEFAULT_MAX_WINDOWS).toBe(200);
  });

  it("splits an oversized single-line paragraph cleanly at sentence boundaries", () => {
    const sentence = "This sentence has several words for testing boundaries. ";
    const text = sentence.repeat(120);
    const cores = splitGrammarCores(text, { maxCoreChars: 500 });

    expect(cores.length).toBeGreaterThan(1);
    for (const core of cores) {
      expect(core.text.length).toBeLessThanOrEqual(500);
      expect(text.slice(core.start, core.end)).toBe(core.text);
    }
    expect(cores[0].start).toBe(0);
    expect(cores[cores.length - 1].end).toBe(text.length);
    for (let i = 1; i < cores.length; i += 1) {
      expect(cores[i].start).toBe(cores[i - 1].end);
      expect(cores[i].index).toBe(i);
    }
    expect(cores[0].text.endsWith(". ")).toBe(true);
  });

  it("does not split UTF-16 surrogate pairs on hard splits or totalChars truncation", () => {
    const unbroken = "a".repeat(9) + "😀" + "b".repeat(10);
    const cores = splitGrammarCores(unbroken, { maxCoreChars: 10 });
    expect(cores[0].text).toBe("a".repeat(9));
    expect(cores[1].text.startsWith("😀")).toBe(true);

    const truncatedCores = splitGrammarCores(unbroken, {
      maxCoreChars: 100,
      maxTotalChars: 10,
    });
    expect(truncatedCores).toHaveLength(1);
    expect(truncatedCores[0].text).toBe("a".repeat(9));
    expect(truncatedCores[0].end).toBe(9);
  });

  it("caps returned windows at maxWindows and splits long cores inside buildGrammarWindows", () => {
    const text = Array.from({ length: 300 }, (_, i) => `Line ${i} text.`).join("\n");
    const windows = buildGrammarWindows(text, { maxWindows: 20 });
    expect(windows).toHaveLength(20);
    expect(windows[0].coreIndex).toBe(0);
    expect(windows[19].coreIndex).toBe(19);

    const longLine = "word ".repeat(2_000);
    const splitWindows = buildGrammarWindows(longLine, {
      maxCoreChars: 4_000,
      maxContextChars: 200,
    });
    expect(splitWindows.length).toBeGreaterThanOrEqual(2);
    for (const win of splitWindows) {
      expect(win.coreLength).toBeLessThanOrEqual(4_000);
    }
  });

  it("reports truncation metadata in scanGrammarWindows and rebases matches across split cores", async () => {
    const cleanResult = await scanGrammarWindows({
      text: "Short paragraph.",
      cache: new GrammarCache(),
      checkGrammar: async () => [],
    });
    expect(cleanResult.stats.truncated).toBe(false);
    expect(cleanResult.stats.truncationReason).toBe(null);
    expect(cleanResult.stats.totalChars).toBe("Short paragraph.".length);
    expect(cleanResult.stats.scannedChars).toBe("Short paragraph.".length);

    const firstPart = "First part of a long line. ".repeat(10);
    const secondPart = "Target typo word here. ".repeat(10);
    const longSingleLine = firstPart + secondPart;
    const typoGlobalOffset = longSingleLine.indexOf("typo");
    const splitResult = await scanGrammarWindows({
      text: longSingleLine,
      cache: new GrammarCache(),
      maxCoreChars: 250,
      checkGrammar: async (requestText) => {
        const idx = requestText.indexOf("typo");
        return idx < 0 ? [] : [matchAt(idx, 4, "SPLIT_MATCH")];
      },
    });
    expect(splitResult.stats.windowCount).toBeGreaterThan(1);
    expect(splitResult.matches.some((m) => m.offset === typoGlobalOffset)).toBe(true);

    const manyLines = Array.from({ length: 15 }, (_, i) => `Sentence ${i}.`).join("\n");
    const winCapped = await scanGrammarWindows({
      text: manyLines,
      cache: new GrammarCache(),
      maxWindows: 5,
      checkGrammar: async () => [],
    });
    expect(winCapped.windows).toHaveLength(5);
    expect(winCapped.stats.truncated).toBe(true);
    expect(winCapped.stats.truncationReason).toBe("maxWindows");
    expect(winCapped.stats.scannedChars).toBeLessThan(manyLines.length);

    const charCapped = await scanGrammarWindows({
      text: "hello world\n".repeat(30),
      cache: new GrammarCache(),
      maxTotalChars: 50,
      checkGrammar: async () => [],
    });
    expect(charCapped.stats.truncated).toBe(true);
    expect(charCapped.stats.truncationReason).toBe("totalChars");
    expect(charCapped.stats.scannedChars).toBeLessThanOrEqual(50);
  });
});
