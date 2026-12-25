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
  return {
    ...actual,
    ensureBackend: vi.fn().mockResolvedValue(true),
    getAiStatus: vi.fn().mockResolvedValue({
      models_ready: { "2b": false, "0.8b": false, quality: false },
      preference: { backend: "auto", model_key: "2b", device: "cpu" },
      active_backend: "bundled",
    }),
    getAiStatusLite: vi.fn().mockResolvedValue({
      models_ready: { "2b": false, "0.8b": false, quality: false },
      preference: { backend: "auto", model_key: "2b", device: "cpu" },
      active_backend: "bundled",
    }),
    getGpuPackages: vi.fn().mockResolvedValue({ packages: [] }),
    getDictionary: vi.fn().mockResolvedValue({ words: [] }),
    setProofreadingLanguage: vi.fn().mockResolvedValue({ ok: true }),
    checkGrammar: vi.fn().mockResolvedValue([
      {
        offset: 0,
        length: 8,
        message: "Spelling error",
        replacements: ["Edited"],
        rule: { id: "TEST_SPELL", description: "Possible spelling mistake" },
      },
    ]),
  };
});

import App from "../App.jsx";
import * as api from "../api.js";
import { resetDraftStorageForTests } from "../draftStorage.js";

async function waitFor(condition, tries = 100) {
  for (let i = 0; i < tries; i++) {
    if (condition()) {
      return true;
    }
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  }
  return false;
}

describe("Proofread formatting updates (#72)", () => {
  let container;
  let root;

  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem("lexicon:aiSetupDone", "true");
    localStorage.setItem("lexicon:document", "<p>Document text.</p>");
    resetDraftStorageForTests();
    vi.clearAllMocks();
    if (!globalThis.ResizeObserver) {
      globalThis.ResizeObserver = class ResizeObserver {
        observe() {}
        unobserve() {}
        disconnect() {}
      };
    }
    if (!Element.prototype.animate) {
      Element.prototype.animate = () => ({ cancel() {}, onfinish: null });
    }
    const rect = {
      left: 0,
      right: 0,
      top: 0,
      bottom: 0,
      width: 0,
      height: 0,
      x: 0,
      y: 0,
    };
    const rects = Object.assign([rect], { item: () => rect });
    Range.prototype.getClientRects = () => rects;
    Range.prototype.getBoundingClientRect = () => rect;
    Element.prototype.getClientRects = () => rects;
    Element.prototype.getBoundingClientRect = () => rect;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  it("keeps Proofread marks on formatting edits and resets after text edits", async () => {
    await act(async () => {
      root.render(<App />);
    });
    expect(await waitFor(() => container.querySelector(".ProseMirror"))).toBe(
      true,
    );

    const proofreadButton = () =>
      Array.from(
        container.querySelectorAll('nav[aria-label="Tool actions"] button'),
      ).find((button) => button.textContent.trim().startsWith("Proofread"));
    const acceptButton = () =>
      container.querySelector('button[aria-label="Accept replacement"]');

    expect(proofreadButton()).toBeTruthy();

    await act(async () => {
      proofreadButton().dispatchEvent(
        new MouseEvent("click", { bubbles: true }),
      );
    });
    expect(await waitFor(acceptButton)).toBe(true);

    const editorEl = container.querySelector(".ProseMirror");
    editorEl.focus();
    await act(async () => {
      editorEl.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "a",
          code: "KeyA",
          keyCode: 65,
          ctrlKey: true,
          bubbles: true,
        }),
      );
    });
    const boldButton = container.querySelector('button[aria-label="Bold"]');
    expect(boldButton).toBeTruthy();
    await act(async () => {
      boldButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(proofreadButton().getAttribute("aria-pressed")).toBe("true");
    expect(acceptButton()).not.toBeNull();

    const callsAfterFirstCheck = api.checkGrammar.mock.calls.length;
    await act(async () => {
      editorEl.innerHTML = "<p>Revised text.</p>";
      editorEl.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(
      await waitFor(
        () => proofreadButton().getAttribute("aria-pressed") === "false",
      ),
    ).toBe(true);
    expect(proofreadButton().getAttribute("aria-pressed")).toBe("false");
    expect(acceptButton()).toBeNull();

    await act(async () => {
      proofreadButton().dispatchEvent(
        new MouseEvent("click", { bubbles: true }),
      );
    });
    expect(
      await waitFor(
        () =>
          api.checkGrammar.mock.calls.length > callsAfterFirstCheck &&
          acceptButton(),
      ),
    ).toBe(true);
    expect(proofreadButton().getAttribute("aria-pressed")).toBe("true");
  }, 120000);
});
