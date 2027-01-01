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

describe("Rewrite with Lex next to inline math", () => {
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
