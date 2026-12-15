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
import * as api from "../api.js";

describe("App onboarding language synchronization (#23)", () => {
  let container;
  let root;

  beforeEach(() => {
    localStorage.clear();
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
    vi.useRealTimers();
  });

  it("applies onboarding language selection to App header, backend, and sample grammar check", async () => {
    await act(async () => {
      root.render(<App />);
    });

    // Wait for lazy AiSetupModal chunk to load in jsdom
    for (let i = 0; i < 20; i++) {
      if (container.querySelector('[aria-labelledby="onboarding-title"]')) break;
      await act(async () => {
        await new Promise((r) => setTimeout(r, 20));
      });
    }

    const dialog = container.querySelector('[aria-labelledby="onboarding-title"]');
    expect(dialog).not.toBeNull();

    // Advance Step 1 -> Step 2 (Language & Typography)
    const step1Continue = Array.from(dialog.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Continue")
    );
    await act(async () => {
      step1Continue.click();
    });

    const langDropdown = Array.from(dialog.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("English (United States)")
    );
    expect(langDropdown).toBeTruthy();
    await act(async () => {
      langDropdown.click();
    });

    const ukOption = Array.from(dialog.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("English (United Kingdom)")
    );
    expect(ukOption).toBeTruthy();

    api.setProofreadingLanguage.mockClear();
    api.checkGrammar.mockClear();

    await act(async () => {
      ukOption.click();
    });

    vi.useFakeTimers();

    // Advance Step 2 -> Step 3 -> Step 4 (ModelManager) -> Skip AI Setup -> Final step
    for (let i = 0; i < 2; i++) {
      const btn = Array.from(dialog.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("Continue")
      );
      await act(async () => {
        btn.click();
      });
    }
    const skipAi = Array.from(dialog.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Skip AI Setup")
    );
    await act(async () => {
      skipAi.click();
    });

    const sampleBtn = Array.from(dialog.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Start Writing with Sample Draft")
    );
    expect(sampleBtn).toBeTruthy();
    await act(async () => {
      sampleBtn.click();
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });

    const langBadge = container.querySelector('button[aria-label="Open language settings"]');
    expect(langBadge?.textContent?.trim()).toBe("en-GB");
    expect(api.setProofreadingLanguage).toHaveBeenCalledWith("en-GB");
    expect(api.checkGrammar).toHaveBeenCalled();
    expect(api.checkGrammar.mock.calls[0][1]).toBe("en-GB");
  });
});
