// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  convertFileSrc: vi.fn((p) => p),
}));
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({
    onDragDropEvent: vi.fn(async () => () => {}),
  }),
}));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
vi.mock("../updater.js", () => ({
  checkForUpdate: vi.fn().mockResolvedValue(null),
  downloadAndInstallUpdate: vi.fn(),
  installAvailableUpdate: vi.fn(),
  restartApp: vi.fn(),
  updaterIsAvailable: vi.fn(() => false),
  updatesManagedByFlatpak: vi.fn().mockResolvedValue(false),
}));
vi.mock("../api.js", async (importOriginal) => {
  const actual = await importOriginal();
  const aiStatus = {
    models_ready: { "2b": true, "0.8b": false, quality: false },
    preference: { backend: "auto", model_key: "2b", device: "cpu" },
    active_backend: "bundled",
  };
  return {
    ...actual,
    ensureBackend: vi.fn().mockResolvedValue(true),
    getAiStatus: vi.fn().mockResolvedValue(aiStatus),
    getAiStatusLite: vi.fn().mockResolvedValue(aiStatus),
    getGpuPackages: vi.fn().mockResolvedValue({ packages: [] }),
    getDictionary: vi.fn().mockResolvedValue({ words: [], revision: 0 }),
    setProofreadingLanguage: vi.fn().mockResolvedValue({ ok: true }),
    checkGrammar: vi.fn(),
    transformText: vi.fn(),
  };
});

import App from "../App.jsx";
import * as api from "../api.js";
import { resetDraftStorageForTests } from "../draftStorage.js";

const FIXES = { teh: "the", recieve: "receive", definately: "definitely", untill: "until" };

async function findTypos(text) {
  return [...text.matchAll(/teh|recieve|definately|untill/g)].map((hit) => ({
    offset: hit.index,
    length: hit[0].length,
    message: "Possible spelling mistake found.",
    replacements: [FIXES[hit[0]]],
    category: "Spelling",
    rule: { id: "TEST_TYPO" },
  }));
}

describe("Review card identity", () => {
  let container;
  let root;

  const cards = () => Array.from(container.querySelectorAll("li[data-match-id]"));
  const settle = (ms = 0) =>
    act(async () => {
      await new Promise((resolve) => setTimeout(resolve, ms));
    });
  const clickIn = async (card, label) => {
    await act(async () => {
      card.querySelector(`button[aria-label="${label}"]`).click();
    });
    // SuggestionCard waits 280 ms before it calls the parent.
    await settle(340);
  };

  async function runTool(name) {
    const button = Array.from(
      container.querySelectorAll('[aria-label="Tool actions"] button'),
    ).find((b) => b.textContent.trim().startsWith(name));
    await act(async () => {
      button.click();
    });
    await settle(100);
  }

  async function proofread(html, tool = "Proofread") {
    localStorage.setItem("lexicon:document", html);
    await act(async () => {
      root.render(<App />);
    });
    for (let i = 0; i < 20 && !container.querySelector(".ProseMirror"); i++) {
      await settle(15);
    }
    await runTool(tool);
  }

  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem("lexicon:aiSetupDone", "true");
    resetDraftStorageForTests();
    api.checkGrammar.mockImplementation(findTypos);
    api.transformText.mockReset();
    api.transformText.mockResolvedValue({ text: "[]" });
    globalThis.ResizeObserver ??= class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
    // jsdom has no layout, so stub the calls that scroll to a card or the caret.
    Element.prototype.animate ??= () => ({ cancel() {}, onfinish: null });
    Element.prototype.scrollTo ??= () => {};
    Range.prototype.getClientRects ??= () => [];
    Range.prototype.getBoundingClientRect ??= () => new DOMRect();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it("keeps the last card usable after Accept then Dismiss", async () => {
    await proofread("<p>We saw teh cat.</p><p>I recieve mail.</p><p>It definately works.</p>");
    expect(cards()).toHaveLength(3);

    await clickIn(cards()[0], "Accept replacement");
    expect(cards()).toHaveLength(2);
    expect(cards().map((card) => card.className).join(" ")).not.toContain("lex-card-slide-out");

    await clickIn(cards()[0], "Dismiss suggestion");
    expect(cards()).toHaveLength(1);
    expect(cards()[0].textContent).toContain("definately");
    expect(cards()[0].className).not.toContain("lex-card-slide-out");

    await clickIn(cards()[0], "Accept replacement");
    expect(container.querySelector(".ProseMirror").textContent).toContain("It definitely works.");
  });

  it("keeps an identical twin's card usable after the first is accepted", async () => {
    await proofread("<p>We saw teh cat.</p><p>We saw teh cat.</p>");
    expect(cards()).toHaveLength(2);

    await clickIn(cards()[0], "Accept replacement");
    expect(cards()).toHaveLength(1);
    expect(cards()[0].className).not.toContain("lex-card-slide-out");
  });

  it.each(["Proofread", "Deep Proofread"])(
    "keeps a card dismissed in %s when another card was accepted just before",
    async (tool) => {
      await proofread("<p>We waited untill noon. I recieve mail.</p>", tool);
      expect(cards()).toHaveLength(2);
      const [first, second] = cards();
      await act(async () => {
        first.querySelector('button[aria-label="Accept replacement"]').click();
        second.querySelector('button[aria-label="Dismiss suggestion"]').click();
      });
      await settle(400);
      // The first click turns the tool off. The second one scans again.
      await runTool(tool);
      await runTool(tool);
      expect(container.querySelector(".ProseMirror").textContent).toBe(
        "We waited until noon. I recieve mail.",
      );
      expect(cards()).toHaveLength(0);
    },
  );

  describe("keyboard shortcuts", () => {
    const text = () => container.querySelector(".ProseMirror").textContent;
    const press = async (key) => {
      await act(async () => {
        window.dispatchEvent(
          new KeyboardEvent("keydown", { key, ctrlKey: true, altKey: true }),
        );
      });
      await settle(50);
    };

    it.each(["Proofread", "Deep Proofread"])("accepts and dismisses cards in %s", async (tool) => {
      await proofread("<p>We waited untill noon. I recieve mail.</p>", tool);
      expect(cards()).toHaveLength(2);

      await press("a");
      expect(text()).toBe("We waited until noon. I recieve mail.");
      expect(cards()).toHaveLength(1);

      await press("d");
      expect(text()).toBe("We waited until noon. I recieve mail.");
      expect(cards()).toHaveLength(0);
    });

    it("scans again after the last Deep Proofread card is accepted", async () => {
      localStorage.setItem("lexicon:deepAutoRecheck", "true");
      await proofread("<p>We waited untill noon.</p>", "Deep Proofread");
      expect(cards()).toHaveLength(1);
      const scans = api.transformText.mock.calls.length;

      await press("a");
      expect(text()).toBe("We waited until noon.");
      // The AI status arrives after the first render. A shortcut that still
      // sees the old status opens Settings and does not scan.
      expect(document.querySelector('[role="dialog"]')).toBeNull();
      expect(api.transformText.mock.calls.length).toBeGreaterThan(scans);
    });
    it("leaves the draft alone while a deep scan hides its cards", async () => {
      const filler = "The quiet garden rests under the warm evening sky today. ".repeat(60);
      const edit = { source: "capable to handle", replacement: "capable of handling" };
      // The first section returns a suggestion. The second one never finishes.
      api.transformText
        .mockResolvedValueOnce({ text: JSON.stringify([edit]) })
        .mockImplementation(() => new Promise(() => {}));
      await proofread(`<p>She is capable to handle it. ${filler}</p>`, "Deep Proofread");
      expect(api.transformText).toHaveBeenCalledTimes(2);
      expect(container.querySelector(".lex-error")).not.toBeNull();
      expect(cards()).toHaveLength(0);

      await press("a");
      await press("d");
      expect(text()).toContain("She is capable to handle it.");
      expect(container.querySelector(".lex-error")).not.toBeNull();
    });
  });
});
