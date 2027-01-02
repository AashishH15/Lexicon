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
import { resetDraftStorageForTests } from "../draftStorage.js";

describe("Reset to Default and the DOCX author", () => {
  let container;
  let root;

  const settle = (ms = 0) =>
    act(async () => {
      await new Promise((resolve) => setTimeout(resolve, ms));
    });
  const authorInput = () =>
    container.querySelector('[data-setting-key="docx-author"] input');

  beforeEach(() => {
    localStorage.clear();
    resetDraftStorageForTests();
    localStorage.setItem("lexicon:aiSetupDone", "true");
    localStorage.setItem("lexicon:docxAuthor", "Dana");
    globalThis.ResizeObserver ??= class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
    Element.prototype.animate ??= () => ({ cancel() {}, onfinish: null });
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

  it("clears the saved author instead of naming one", async () => {
    await act(async () => {
      root.render(<App />);
    });
    await act(async () => {
      container.querySelector('[aria-label="Open settings"]').click();
    });
    for (let i = 0; i < 20 && !authorInput(); i++) await settle(20);
    expect(authorInput().value).toBe("Dana");

    const reset = Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent.trim() === "Reset to Default",
    );
    await act(async () => {
      reset.click();
    });

    expect(authorInput().value).toBe("");
    expect(localStorage.getItem("lexicon:docxAuthor")).toBeNull();
    expect(reset.disabled).toBe(true);
  });
});
