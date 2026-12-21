// @vitest-environment jsdom
import { act } from "react";
import React from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Settings, { SETTINGS_DEFAULTS } from "../Settings.jsx";
import {
  UI_INTERFACE_SIZE_PRESETS,
  UI_ZOOM_DEFAULT_MODE,
  UI_ZOOM_MODE_AUTO,
  UI_ZOOM_MODE_MANUAL,
  UI_ZOOM_MODE_STORAGE_KEY,
  UI_ZOOM_STORAGE_KEY,
  setUiZoom,
} from "../uiZoom.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("../api.js", () => ({
  getAiStatus: vi.fn(),
  downloadModel: vi.fn(),
  getModelStatus: vi.fn(),
  cancelModelDownload: vi.fn(),
  deleteModel: vi.fn(),
  cleanupLegacyModel: vi.fn(),
  setAiPreference: vi.fn(),
  getHardwareProfile: vi.fn(),
  setHardwareSettings: vi.fn(),
  openExternalUrl: vi.fn(),
}));

import * as api from "../api.js";

let container;
let root;
let originalScrollIntoView;

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  originalScrollIntoView = Object.getOwnPropertyDescriptor(
    Element.prototype,
    "scrollIntoView",
  );
  Element.prototype.scrollIntoView = vi.fn();
  api.getAiStatus.mockResolvedValue({
    ollama_available: false,
    lmstudio_available: false,
    lmstudio_server_available: false,
    lmstudio_auth_required: false,
    lmstudio_models: [],
    lmstudio_loaded_models: [],
    models_ready: { "2b": true },
    model_key: "2b",
    active_backend: "bundled",
    preference: { backend: "bundled", model_key: "2b" },
  });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
  if (originalScrollIntoView) {
    Object.defineProperty(
      Element.prototype,
      "scrollIntoView",
      originalScrollIntoView,
    );
  } else {
    delete Element.prototype.scrollIntoView;
  }
});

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
    proseScanEnabled: false,
    onProseScanChange: noop,
    betaOptIn: false,
    onBetaOptInChange: noop,
    docxAuthor: "",
    onDocxAuthorChange: noop,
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

async function clickTab(label) {
  const tab = Array.from(container.querySelectorAll("button")).find(
    (button) => button.textContent.trim() === label,
  );
  expect(tab).toBeTruthy();
  await act(async () => {
    tab.click();
  });
}

function interfaceButtons() {
  const section = container.querySelector('[data-setting-key="interface-size"]');
  expect(section).not.toBeNull();
  return Array.from(section.querySelectorAll("button")).filter((button) =>
    /^\d+%$/.test(button.textContent.trim()),
  );
}

function modeButton(label) {
  const section = container.querySelector('[data-setting-key="interface-size"]');
  expect(section).not.toBeNull();
  const button = Array.from(section.querySelectorAll("button")).find(
    (item) => item.textContent.trim() === label,
  );
  expect(button).toBeTruthy();
  return button;
}

describe("Settings Appearance interface size", () => {
  it("renders percentage presets and selects 100% by default", async () => {
    await act(async () => {
      root.render(<Settings {...settingsProps()} />);
    });
    await clickTab("Appearance");

    const buttons = interfaceButtons();
    expect(buttons.map((button) => button.textContent.trim())).toEqual(
      UI_INTERFACE_SIZE_PRESETS.map((preset) => `${preset}%`),
    );
    expect(
      buttons.map((button) => button.getAttribute("aria-pressed")),
    ).toEqual(["true", "false", "false", "false"]);
    expect(modeButton("Auto").getAttribute("aria-pressed")).toBe("true");
    expect(modeButton("Manual").getAttribute("aria-pressed")).toBe("false");
  });

  it("applies a preset without changing the editor font size preference", async () => {
    await act(async () => {
      root.render(<Settings {...settingsProps()} />);
    });
    await clickTab("Appearance");
    const [, , button125] = interfaceButtons();
    await act(async () => {
      button125.click();
    });

    expect(localStorage.getItem(UI_ZOOM_STORAGE_KEY)).toBe("125");
    expect(localStorage.getItem(UI_ZOOM_MODE_STORAGE_KEY)).toBe(
      UI_ZOOM_MODE_MANUAL,
    );
    expect(localStorage.getItem("lexicon:fontSize")).toBeNull();
    expect(button125.getAttribute("aria-pressed")).toBe("true");
    expect(interfaceButtons()[0].getAttribute("aria-pressed")).toBe("false");
  });

  it("loads a stored interface size and follows external zoom changes", async () => {
    localStorage.setItem(UI_ZOOM_STORAGE_KEY, "150");
    await act(async () => {
      root.render(<Settings {...settingsProps()} />);
    });
    await clickTab("Appearance");
    expect(interfaceButtons()[3].getAttribute("aria-pressed")).toBe("true");
    expect(modeButton("Manual").getAttribute("aria-pressed")).toBe("true");
    expect(modeButton("Auto").getAttribute("aria-pressed")).toBe("false");

    await act(async () => {
      setUiZoom(110);
    });
    expect(interfaceButtons()[1].getAttribute("aria-pressed")).toBe("true");
    expect(interfaceButtons()[3].getAttribute("aria-pressed")).toBe("false");
  });

  it("enables Reset to Default when only the interface size changed and resets it", async () => {
    localStorage.setItem(UI_ZOOM_STORAGE_KEY, "150");
    const onResetDefaults = vi.fn();
    await act(async () => {
      root.render(
        <Settings {...settingsProps({ onResetDefaults })} />,
      );
    });

    const resetButton = Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent.trim() === "Reset to Default",
    );
    expect(resetButton).toBeTruthy();
    expect(resetButton.disabled).toBe(false);

    await act(async () => {
      resetButton.click();
    });
    expect(onResetDefaults).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(UI_ZOOM_STORAGE_KEY)).toBeNull();
    expect(localStorage.getItem(UI_ZOOM_MODE_STORAGE_KEY)).toBe(
      UI_ZOOM_DEFAULT_MODE,
    );
    expect(resetButton.disabled).toBe(true);
  });

  it("switches between Auto and Manual and lets a preset return to Manual", async () => {
    await act(async () => {
      root.render(<Settings {...settingsProps()} />);
    });
    await clickTab("Appearance");

    expect(modeButton("Auto").getAttribute("aria-pressed")).toBe("true");
    expect(modeButton("Manual").getAttribute("aria-pressed")).toBe("false");

    await act(async () => {
      modeButton("Manual").click();
    });
    expect(localStorage.getItem(UI_ZOOM_MODE_STORAGE_KEY)).toBe(
      UI_ZOOM_MODE_MANUAL,
    );
    expect(localStorage.getItem(UI_ZOOM_STORAGE_KEY)).toBe("100");
    expect(modeButton("Manual").getAttribute("aria-pressed")).toBe("true");
    expect(modeButton("Auto").getAttribute("aria-pressed")).toBe("false");

    await act(async () => {
      modeButton("Auto").click();
    });
    expect(localStorage.getItem(UI_ZOOM_MODE_STORAGE_KEY)).toBe(
      UI_ZOOM_MODE_AUTO,
    );
    expect(modeButton("Auto").getAttribute("aria-pressed")).toBe("true");
    expect(modeButton("Manual").getAttribute("aria-pressed")).toBe("false");

    const [, , button125] = interfaceButtons();
    await act(async () => {
      button125.click();
    });
    expect(localStorage.getItem(UI_ZOOM_STORAGE_KEY)).toBe("125");
    expect(localStorage.getItem(UI_ZOOM_MODE_STORAGE_KEY)).toBe(
      UI_ZOOM_MODE_MANUAL,
    );
    expect(modeButton("Manual").getAttribute("aria-pressed")).toBe("true");
  });
});

function activePanelKeys() {
  const heading = container.querySelector("h2");
  expect(heading).not.toBeNull();
  return Array.from(
    heading.parentElement.querySelectorAll("[data-setting-key]"),
  ).map((element) => element.getAttribute("data-setting-key"));
}

async function searchFor(query) {
  const input = container.querySelector('input[aria-label="Search settings"]');
  expect(input).not.toBeNull();
  const setInputValue = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  ).set;
  await act(async () => {
    input.focus();
  });
  await act(async () => {
    setInputValue.call(input, query);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function selectSearchResult(label) {
  const result = Array.from(container.querySelectorAll("button")).find(
    (button) => button.textContent.includes(label),
  );
  expect(result).toBeTruthy();
  expect(result.textContent).toContain("Appearance");
  await act(async () => {
    result.dispatchEvent(
      new MouseEvent("mousedown", { bubbles: true, cancelable: true }),
    );
  });
}

describe("Settings Appearance font and line spacing controls", () => {
  it("no longer renders Font Size or Line Spacing in General", async () => {
    await act(async () => {
      root.render(<Settings {...settingsProps()} />);
    });

    expect(container.querySelector("h2").textContent.trim()).toBe("General");
    expect(container.querySelector('[data-setting-key="font-size"]')).toBeNull();
    expect(
      container.querySelector('[data-setting-key="line-spacing"]'),
    ).toBeNull();
  });

  it("orders compact typography controls directly below Interface Size", async () => {
    await act(async () => {
      root.render(<Settings {...settingsProps()} />);
    });
    await clickTab("Appearance");

    expect(container.querySelector("h2").textContent.trim()).toBe(
      "Appearance",
    );
    expect(activePanelKeys()).toEqual([
      "interface-size",
      "font-size",
      "line-spacing",
      "typography-preset",
      "paper-texture",
      "reading-mode",
    ]);
  });

  it("jumps to Appearance and highlights Font Size from Settings search", async () => {
    await act(async () => {
      root.render(<Settings {...settingsProps()} />);
    });
    await searchFor("font size");
    await selectSearchResult("Font Size");

    expect(container.querySelector("h2").textContent.trim()).toBe(
      "Appearance",
    );
    const control = container.querySelector('[data-setting-key="font-size"]');
    expect(control).not.toBeNull();
    expect(control.className).toContain("ring-2");
    expect(control.className).toContain("bg-[rgba(31,108,159,0.22)]");
    const lineSpacing = container.querySelector(
      '[data-setting-key="line-spacing"]',
    );
    expect(lineSpacing).not.toBeNull();
    expect(lineSpacing.className).not.toContain("ring-2");
  });

  it("jumps to Appearance and highlights Line Spacing from Settings search", async () => {
    await act(async () => {
      root.render(<Settings {...settingsProps()} />);
    });
    await searchFor("line spacing");
    await selectSearchResult("Line Spacing");

    expect(container.querySelector("h2").textContent.trim()).toBe(
      "Appearance",
    );
    const control = container.querySelector(
      '[data-setting-key="line-spacing"]',
    );
    expect(control).not.toBeNull();
    expect(control.className).toContain("ring-2");
    expect(control.className).toContain("bg-[rgba(31,108,159,0.22)]");
    const fontSize = container.querySelector('[data-setting-key="font-size"]');
    expect(fontSize).not.toBeNull();
    expect(fontSize.className).not.toContain("ring-2");
  });
});
