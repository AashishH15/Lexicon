// @vitest-environment jsdom
import { act } from "react";
import React from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Settings, { SETTINGS_DEFAULTS } from "../Settings.jsx";
import OnboardingModal from "../OnboardingModal.jsx";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("@tauri-apps/plugin-opener", () => ({
  openUrl: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../api.js", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    openExternalUrl: vi.fn(),
    getGpuPackages: vi.fn(),
    installGpuPackage: vi.fn(),
    getAiStatus: vi.fn().mockResolvedValue({
      models_ready: { "2b": false },
      preference: { backend: "auto", model_key: "2b" },
      active_backend: "bundled",
    }),
    getExtensionPairingStatus: vi.fn().mockResolvedValue({ paired: false }),
    createExtensionPairingCode: vi.fn().mockResolvedValue({ code: "ABCD-2345" }),
    revokeExtensionPairing: vi.fn().mockResolvedValue({ ok: true }),
  };
});

import * as api from "../api.js";
import { openUrl } from "@tauri-apps/plugin-opener";

const ISSUES_CHOOSE_URL = "https://github.com/AashishH15/Lexicon/issues/new/choose";
const DISCORD_URL = "https://discord.gg/nDCedWH3SV";

function settingsProps(overrides = {}) {
  const noop = () => {};
  return {
    open: true,
    language: SETTINGS_DEFAULTS.language,
    onLanguageChange: noop,
    fontSize: SETTINGS_DEFAULTS.fontSize,
    onFontSizeChange: noop,
    lineSpacing: SETTINGS_DEFAULTS.lineSpacing,
    onLineSpacingChange: noop,
    focusMode: false,
    onFocusModeChange: noop,
    proseScanEnabled: true,
    onProseScanChange: noop,
    betaOptIn: false,
    onBetaOptInChange: noop,
    docxAuthor: "",
    onDocxAuthorChange: noop,
    editorWidth: SETTINGS_DEFAULTS.editorWidth,
    onEditorWidthChange: noop,
    typographyPreset: SETTINGS_DEFAULTS.typographyPreset,
    onTypographyPresetChange: noop,
    paperTexture: SETTINGS_DEFAULTS.paperTexture,
    onPaperTextureChange: noop,
    readingMode: SETTINGS_DEFAULTS.readingMode,
    onReadingModeChange: noop,
    onShortcutChange: noop,
    onResetShortcut: noop,
    onResetAllShortcuts: noop,
    onResetDefaults: noop,
    onCheckForUpdates: noop,
    updateState: {
      status: "idle",
      update: null,
      message: "",
      progress: null,
      dismissed: false,
    },
    onClose: noop,
    focusSettingKey: null,
    onFocusSettingConsumed: noop,
    userDictionary: [],
    onAddWord: noop,
    onRemoveWord: noop,
    documentHistory: [],
    transformHistory: [],
    autoDraftMode: true,
    onAutoDraftModeChange: noop,
    onManualSave: noop,
    onReapplyTransform: noop,
    onToggleDraftLock: noop,
    onToggleTransformLock: noop,
    onClearDrafts: noop,
    onClearTransforms: noop,
    ...overrides,
  };
}

describe("Feedback and Discord links", () => {
  let container;
  let root;

  const findButton = (label, rootEl = container) =>
    Array.from(rootEl.querySelectorAll("button")).find((btn) =>
      btn.textContent?.includes(label),
    );

  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    api.getGpuPackages.mockResolvedValue({ packages: [] });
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

  it("opens GitHub issue chooser and Discord separately from Settings About & Feedback", async () => {
    await act(async () => {
      root.render(<Settings {...settingsProps()} />);
    });

    const nav = container.querySelector("nav");
    const aboutTab = findButton("About & Feedback", nav);
    expect(aboutTab).toBeTruthy();

    await act(async () => {
      aboutTab.click();
    });

    const feedbackBtn = findButton("Send feedback or report an issue");
    const discordBtn = findButton("Discord");
    expect(feedbackBtn).toBeTruthy();
    expect(discordBtn).toBeTruthy();

    await act(async () => {
      feedbackBtn.click();
    });
    expect(api.openExternalUrl).toHaveBeenCalledWith(ISSUES_CHOOSE_URL);

    await act(async () => {
      discordBtn.click();
    });
    expect(api.openExternalUrl).toHaveBeenCalledWith(DISCORD_URL);
  });

  it("opens GitHub issue chooser from OnboardingModal final step", async () => {
    await act(async () => {
      root.render(<OnboardingModal onClose={vi.fn()} onFinish={vi.fn()} />);
    });

    // Advance through Steps 1-4 (no GPU step when gpuPackages is empty).
    for (let i = 0; i < 4; i += 1) {
      const nextBtn = findButton("Continue") || findButton("Skip");
      expect(nextBtn).toBeTruthy();
      await act(async () => {
        nextBtn.click();
      });
    }

    expect(container.textContent).toContain("You're Ready to Write!");

    const feedbackBtn = findButton("Send feedback or report an issue");
    expect(feedbackBtn).toBeTruthy();

    await act(async () => {
      feedbackBtn.click();
    });

    expect(openUrl).toHaveBeenCalledWith(ISSUES_CHOOSE_URL);
  });
});
