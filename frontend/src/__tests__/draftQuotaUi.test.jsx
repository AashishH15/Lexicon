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
    checkGrammar: vi.fn().mockResolvedValue([]),
  };
});

import App from "../App.jsx";
import { resetDraftStorageForTests } from "../draftStorage.js";

describe("App storage quota alert UI (#24A)", () => {
  let container;
  let root;

  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem("lexicon:aiSetupDone", "true");
    resetDraftStorageForTests();
    vi.restoreAllMocks();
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

  it("shows a visible alert when saving a draft with base64 images exceeds storage, then clears once saved", async () => {
    let failDocWrites = true;
    const origSetItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (k, v) {
      if (k === "lexicon:document" && failDocWrites) {
        throw new DOMException("Quota exceeded", "QuotaExceededError");
      }
      return origSetItem.call(this, k, v);
    });

    await act(async () => {
      root.render(<App />);
    });

    for (let i = 0; i < 20; i++) {
      if (container.querySelector(".ProseMirror")) break;
      await act(async () => {
        await new Promise((r) => setTimeout(r, 15));
      });
    }

    const editorEl = container.querySelector(".ProseMirror");
    expect(editorEl).not.toBeNull();

    // Trigger an edit containing an inline base64 image while localStorage rejects.
    await act(async () => {
      editorEl.innerHTML =
        '<p>Draft with image</p><img src="data:image/png;base64,iVBORw0KGgo=">';
      editorEl.dispatchEvent(new Event("input", { bubbles: true }));
    });

    for (let i = 0; i < 20; i++) {
      if (container.querySelector('[role="alert"]')) break;
      await act(async () => {
        await new Promise((r) => setTimeout(r, 20));
      });
    }

    const alertEl = container.querySelector('[role="alert"]');
    expect(alertEl).not.toBeNull();
    expect(alertEl.textContent).toMatch(/storage|quota|save|export/i);

    // Subsequent successful save clears the warning automatically.
    failDocWrites = false;
    await act(async () => {
      editorEl.innerHTML = "<p>Compact text draft</p>";
      editorEl.dispatchEvent(new Event("input", { bubbles: true }));
    });

    for (let i = 0; i < 20; i++) {
      if (!container.querySelector('[role="alert"]')) break;
      await act(async () => {
        await new Promise((r) => setTimeout(r, 20));
      });
    }
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it("shows a visible alert when saving document history fails without crashing", async () => {
    const origSetItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (k, v) {
      if (k === "lexicon:document_history") {
        throw new DOMException("Quota exceeded", "QuotaExceededError");
      }
      return origSetItem.call(this, k, v);
    });

    await act(async () => {
      root.render(<App />);
    });

    for (let i = 0; i < 20; i++) {
      if (container.querySelector('[role="alert"]')) break;
      await act(async () => {
        await new Promise((r) => setTimeout(r, 20));
      });
    }

    const alertEl = container.querySelector('[role="alert"]');
    expect(alertEl).not.toBeNull();
    expect(alertEl.textContent).toMatch(/draft history|history/i);
  });
});
