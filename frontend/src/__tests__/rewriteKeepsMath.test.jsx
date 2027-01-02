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
    checkGrammar: vi.fn().mockResolvedValue([]),
    transformText: vi.fn(),
  };
});

import App from "../App.jsx";
import * as api from "../api.js";
import { resetDraftStorageForTests } from "../draftStorage.js";

const MATH = '<span data-type="inline-math" data-latex="E = mc^2"></span>';
const WITH_MATH = `<p>The law ${MATH} was written by her.</p>`;
const WITHOUT_MATH = "<p>The report was written by her.</p>";

describe("Rewrite with Lex replaces only its own sentence", () => {
  let container;
  let root;

  const proseMirror = () => container.querySelector(".ProseMirror");
  const rewriteButton = () =>
    container.querySelector('button[aria-label="Rewrite in active voice with Lex"]');
  const settle = (ms = 0) =>
    act(async () => {
      await new Promise((resolve) => setTimeout(resolve, ms));
    });
  const click = async (button, wait = 30) => {
    await act(async () => {
      button.click();
    });
    await settle(wait);
  };

  async function openTool(name, html) {
    localStorage.setItem("lexicon:document", html);
    await act(async () => {
      root.render(<App />);
    });
    for (let i = 0; i < 20 && !proseMirror(); i++) await settle(15);
    const button = Array.from(
      container.querySelectorAll('[aria-label="Tool actions"] button'),
    ).find((b) => b.textContent.trim().startsWith(name));
    await click(button, 100);
    expect(container.textContent).toContain("Passive voice");
  }

  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem("lexicon:aiSetupDone", "true");
    localStorage.setItem("lexicon:proseScanEnabled", "true");
    resetDraftStorageForTests();
    api.transformText.mockReset();
    api.transformText.mockResolvedValue({ text: "She wrote it." });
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

  it("rewrites the whole sentence when it holds no equation", async () => {
    await openTool("Proofread", WITHOUT_MATH);
    await click(rewriteButton());
    await click(
      container.querySelector('button[aria-label="Accept AI rewrite"]'),
      340,
    );
    expect(proseMirror().textContent).toBe("She wrote it.");
  });

  describe("after another card is accepted", () => {
    const acceptButton = () =>
      container.querySelector('button[aria-label="Accept replacement"]');
    const acceptRewriteButton = () =>
      container.querySelector('button[aria-label="Accept AI rewrite"]');

    beforeEach(() => {
      api.checkGrammar.mockImplementation(async (text) =>
        [...text.matchAll(/Teh/g)].map((hit) => ({
          offset: hit.index,
          length: 3,
          message: "Possible spelling mistake found.",
          replacements: ["The big old"],
          category: "Spelling",
          rule: { id: "TEST_TYPO" },
        })),
      );
      // Only the document scan sends a requestId. Return its text unchanged.
      api.transformText.mockImplementation(async ({ text, requestId }) => ({
        text: requestId ? text : "She wrote it.",
      }));
    });

    afterEach(() => {
      api.checkGrammar.mockReset();
      api.checkGrammar.mockResolvedValue([]);
    });

    it("replaces the right sentence", async () => {
      await openTool(
        "Deep Proofread",
        "<p>Teh cat sat down. The report was written by her. It was good.</p>",
      );
      await click(acceptButton(), 340);
      await click(rewriteButton());
      await click(acceptRewriteButton(), 340);
      expect(proseMirror().textContent).toBe(
        "The big old cat sat down. She wrote it. It was good.",
      );
    });

    it("stays on its own sentence when a dismissed card has the same phrase", async () => {
      await openTool(
        "Deep Proofread",
        "<p>The memo was written by her. Teh cat sat down. The report was written by her.</p>",
      );
      const firstPassiveCard = rewriteButton().closest("li");
      await click(
        firstPassiveCard.querySelector('button[aria-label="Dismiss suggestion"]'),
        340,
      );
      await click(acceptButton(), 340);
      await click(rewriteButton());
      await click(acceptRewriteButton(), 340);
      expect(proseMirror().textContent).toBe(
        "The memo was written by her. The big old cat sat down. She wrote it.",
      );
    });

    it.each(["Proofread", "Deep Proofread"])(
      "replaces the right sentence in %s when both cards are accepted at once",
      async (tool) => {
        await openTool(
          tool,
          "<p>Teh cat sat down. The report was written by her. It was good.</p>",
        );
        await click(rewriteButton());
        await act(async () => {
          acceptButton().click();
          acceptRewriteButton().click();
        });
        await settle(400);
        expect(proseMirror().textContent).toBe(
          "The big old cat sat down. She wrote it. It was good.",
        );
      },
    );

    it.each(["Proofread", "Deep Proofread"])(
      "ignores a second rewrite in %s when the first one replaced its sentence",
      async (tool) => {
        // The text after the sentence must be longer than the sentence.
        const REST = "We saw the cat. ".repeat(6).trim();
        await openTool(
          tool,
          `<p>The report was written by her and the memo was signed by him. ${REST}</p>`,
        );
        await click(rewriteButton());
        await click(rewriteButton());
        const accepts = container.querySelectorAll(
          'button[aria-label="Accept AI rewrite"]',
        );
        expect(accepts).toHaveLength(2);
        await act(async () => {
          accepts.forEach((button) => button.click());
        });
        await settle(400);
        expect(proseMirror().textContent).toBe(`She wrote it. ${REST}`);
      },
    );

    it.each(["Proofread", "Deep Proofread"])(
      "changes the right words in %s when three cards are accepted at once",
      async (tool) => {
        await openTool(
          tool,
          "<p>Teh cat sat down. The report was written by her. We fed Teh dog.</p>",
        );
        await click(rewriteButton());
        const typos = container.querySelectorAll(
          'button[aria-label="Accept replacement"]',
        );
        expect(typos).toHaveLength(2);
        // A finished re-check would correct the positions and hide the error.
        api.checkGrammar.mockImplementation(() => new Promise(() => {}));
        // React must render between the accepts, as it does in a browser.
        await click(typos[0], 40);
        await click(acceptRewriteButton(), 40);
        await click(typos[1], 40);
        for (let i = 0; i < 20; i++) await settle(20);
        expect(proseMirror().textContent).toBe(
          "The big old cat sat down. She wrote it. We fed The big old dog.",
        );
      },
    );
    it("keeps a click in Proofread when the re-check finishes before it applies", async () => {
      await openTool("Proofread", "<p>Teh cat saw Teh dog. It was written by her.</p>");
      const accepts = container.querySelectorAll(
        'button[aria-label="Accept replacement"]',
      );
      expect(accepts).toHaveLength(2);
      await click(accepts[0], 200);
      await click(accepts[1], 400);
      expect(proseMirror().textContent).toBe(
        "The big old cat saw The big old dog. It was written by her.",
      );
    });

    it("discards a rewrite of the sentence as it was before the change", async () => {
      await openTool("Deep Proofread", "<p>Teh report was written by her.</p>");
      await click(rewriteButton());
      expect(acceptRewriteButton()).not.toBeNull();

      await click(acceptButton(), 340);
      expect(acceptRewriteButton()).toBeNull();
      await click(rewriteButton());
      expect(api.transformText).toHaveBeenLastCalledWith(
        expect.objectContaining({ text: "The big old report was written by her." }),
      );
    });
  });

  it.each(["Proofread", "Deep Proofread"])(
    "offers no sentence rewrite in %s when the sentence holds an equation",
    async (tool) => {
      await openTool(tool, WITH_MATH);
      expect(rewriteButton()).toBeNull();
      expect(
        container.querySelector('button[aria-label="Dismiss suggestion"]'),
      ).not.toBeNull();
    },
  );
});
