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
    models_ready: { "2b": false, "0.8b": false, quality: false },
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
  };
});

import App from "../App.jsx";
import * as api from "../api.js";
import { resetDraftStorageForTests } from "../draftStorage.js";

const INLINE_LATEX = "E = mc^2";
const BLOCK_LATEX = "x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}";

// The " ," result mirrors what LanguageTool 6.8 returns
// (COMMA_PARENTHESIS_WHITESPACE) for the gap an inline equation leaves.
async function checkSample(text) {
  const rules = [
    { find: /They is/g, fix: "They are", id: "TEST_AGREEMENT" },
    { find: / ,/g, fix: ",", id: "COMMA_PARENTHESIS_WHITESPACE" },
  ];
  return rules.flatMap(({ find, fix, id }) =>
    [...text.matchAll(find)].map((hit) => ({
      offset: hit.index,
      length: hit[0].length,
      message: id,
      replacements: [fix],
      category: "Grammar",
      rule: { id },
    })),
  );
}

describe("Onboarding sample draft", () => {
  let container;
  let root;

  const settle = (ms = 0) =>
    act(async () => {
      await new Promise((resolve) => setTimeout(resolve, ms));
    });
  const buttonWith = (text, scope = container) =>
    Array.from(scope.querySelectorAll("button")).find((b) =>
      b.textContent.includes(text),
    );
  const click = (button) =>
    act(async () => {
      button.click();
    });
  const proseMirror = () => container.querySelector(".ProseMirror");

  function mathNodes() {
    const nodes = {};
    proseMirror().editor.state.doc.descendants((node) => {
      if (node.type.name === "inlineMath" || node.type.name === "blockMath") {
        nodes[node.type.name] = node.attrs.latex;
      }
    });
    return nodes;
  }

  async function loadSample() {
    await act(async () => {
      root.render(<App />);
    });
    const findDialog = () =>
      container.querySelector('[aria-labelledby="onboarding-title"]');
    for (let i = 0; i < 20 && !findDialog(); i++) await settle(20);
    const dialog = findDialog();
    for (let i = 0; i < 3; i++) await click(buttonWith("Continue", dialog));
    await click(buttonWith("Skip AI Setup", dialog));
    await click(buttonWith("Start Writing with Sample Draft", dialog));
    await settle(200);
  }

  beforeEach(() => {
    localStorage.clear();
    resetDraftStorageForTests();
    api.checkGrammar.mockReset();
    api.checkGrammar.mockImplementation(checkSample);
    // jsdom has no layout, so stub the calls that scroll to a card or the caret.
    globalThis.ResizeObserver ??= class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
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

  it("loads both equations as math nodes that KaTeX renders", async () => {
    await loadSample();

    expect(mathNodes()).toEqual({
      inlineMath: INLINE_LATEX,
      blockMath: BLOCK_LATEX,
    });
    expect(mathNodes().blockMath).not.toContain("\\\\");
    expect(container.querySelectorAll(".ProseMirror .katex")).toHaveLength(2);
    expect(container.querySelector(".ProseMirror .katex-error")).toBeNull();
    expect(api.checkGrammar).toHaveBeenCalled();
    for (const [text] of api.checkGrammar.mock.calls) {
      expect(text).not.toMatch(/mc\^2|frac|\$/);
    }
  });

  it("shows the sample suggestions without a click on Proofread", async () => {
    await loadSample();

    const cards = container.querySelectorAll("li[data-match-id]");
    expect(cards.length).toBeGreaterThan(0);
    expect(cards[0].textContent).toContain("They are");
  });

  it("keeps both equations when Accept All runs on the sample", async () => {
    await loadSample();

    await click(container.querySelector('button[aria-label^="Accept all"]'));
    await settle(600);

    expect(proseMirror().textContent).toContain("They are going to love");
    expect(mathNodes()).toEqual({
      inlineMath: INLINE_LATEX,
      blockMath: BLOCK_LATEX,
    });
  });
});
