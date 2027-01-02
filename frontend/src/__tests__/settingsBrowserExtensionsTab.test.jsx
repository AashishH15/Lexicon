// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import React from "react";
import { createRoot } from "react-dom/client";
import { act } from "react";
import Settings, { SETTINGS_DEFAULTS } from "../Settings.jsx";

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
  getExtensionPairingStatus: vi.fn(),
  createExtensionPairingCode: vi.fn(),
  revokeExtensionPairing: vi.fn(),
}));

import * as api from "../api.js";

let container;
let root;

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  api.getExtensionPairingStatus.mockResolvedValue({ paired: false });
  api.createExtensionPairingCode.mockResolvedValue({ code: "ABCD-2345" });
  api.revokeExtensionPairing.mockResolvedValue({ ok: true });
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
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

function getSidebarButtons() {
  const nav = container.querySelector("nav");
  return Array.from(nav?.querySelectorAll("button") || []);
}

function findButtonByText(text, rootEl = container) {
  return Array.from(rootEl.querySelectorAll("button")).find(
    (btn) => btn.textContent.trim() === text,
  );
}

async function flushPromises() {
  await act(async () => {
    await Promise.resolve();
  });
}

describe("Settings Browser Extensions tab", () => {
  it("places Browser Extensions right after Shortcuts and before About & Feedback", async () => {
    await act(async () => {
      root.render(<Settings {...settingsProps()} />);
    });

    const labels = getSidebarButtons().map((btn) => btn.textContent.trim());
    const shortcutsIdx = labels.indexOf("Shortcuts");
    const extensionsIdx = labels.indexOf("Browser Extensions");
    const aboutIdx = labels.indexOf("About & Feedback");

    expect(shortcutsIdx).toBeGreaterThanOrEqual(0);
    expect(extensionsIdx).toBe(shortcutsIdx + 1);
    expect(aboutIdx).toBe(extensionsIdx + 1);
  });

  it("moves the card out of About & Feedback and scopes pairing status fetching to the new tab", async () => {
    await act(async () => {
      root.render(<Settings {...settingsProps()} />);
    });
    await flushPromises();
    expect(api.getExtensionPairingStatus).not.toHaveBeenCalled();

    const aboutBtn = findButtonByText("About & Feedback", container.querySelector("nav"));
    await act(async () => {
      aboutBtn.click();
    });
    await flushPromises();
    expect(
      container.querySelector('[data-setting-key="browser-extensions"]'),
    ).toBeNull();
    expect(api.getExtensionPairingStatus).not.toHaveBeenCalled();

    const extensionsBtn = findButtonByText(
      "Browser Extensions",
      container.querySelector("nav"),
    );
    expect(extensionsBtn).toBeDefined();
    await act(async () => {
      extensionsBtn.click();
    });
    await flushPromises();

    const card = container.querySelector(
      '[data-setting-key="browser-extensions"]',
    );
    expect(card).not.toBeNull();
    expect(container.querySelector("h2")?.textContent.trim()).toBe(
      "Browser Extensions",
    );
    expect(card.querySelector("p")?.textContent.trim()).not.toBe(
      "Browser extensions",
    );
    expect(api.getExtensionPairingStatus).toHaveBeenCalledTimes(1);
    expect(card.textContent).toContain("Not paired");

    api.getExtensionPairingStatus.mockResolvedValueOnce({ paired: true });
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    await flushPromises();
    expect(api.getExtensionPairingStatus).toHaveBeenCalledTimes(2);
    expect(card.textContent).toContain("Paired");

    await act(async () => {
      aboutBtn.click();
    });
    await flushPromises();
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    await flushPromises();
    expect(api.getExtensionPairingStatus).toHaveBeenCalledTimes(2);
  });

  it("opens the live Chrome and Firefox store listings", async () => {
    await act(async () => {
      root.render(
        <Settings {...settingsProps({ focusSettingKey: "browser-extensions" })} />,
      );
    });
    await flushPromises();

    const card = container.querySelector(
      '[data-setting-key="browser-extensions"]',
    );
    expect(card.textContent).not.toContain("Official store links will be added");
    expect(card.textContent).not.toContain("View extension releases");

    for (const [label, url] of [
      [
        "Chrome Web Store",
        "https://chromewebstore.google.com/detail/lexicon/mpobgieneiepladgdcdmjneggffjaoai",
      ],
      [
        "Firefox Add-ons",
        "https://addons.mozilla.org/en-US/firefox/addon/lexicon-writer/",
      ],
    ]) {
      const button = findButtonByText(label, card);
      expect(button).toBeDefined();
      await act(async () => {
        button.click();
      });
      expect(api.openExternalUrl).toHaveBeenLastCalledWith(url);
    }
    expect(api.openExternalUrl).toHaveBeenCalledTimes(2);
  });

  it("generates and revokes a pairing code from the Browser Extensions tab", async () => {
    api.getExtensionPairingStatus.mockResolvedValueOnce({ paired: true });

    await act(async () => {
      root.render(<Settings {...settingsProps()} />);
    });
    await act(async () => {
      findButtonByText(
        "Browser Extensions",
        container.querySelector("nav"),
      )?.click();
    });
    await flushPromises();

    const card = container.querySelector(
      '[data-setting-key="browser-extensions"]',
    );
    expect(card).not.toBeNull();

    await act(async () => {
      findButtonByText("Generate pairing code", card)?.click();
    });
    await flushPromises();
    expect(api.createExtensionPairingCode).toHaveBeenCalledTimes(1);
    expect(
      card.querySelector('[data-testid="extension-pairing-code"]')?.textContent,
    ).toBe("ABCD-2345");

    await act(async () => {
      findButtonByText("Revoke pairing", card)?.click();
    });
    await flushPromises();
    expect(api.revokeExtensionPairing).toHaveBeenCalledTimes(1);
    expect(card.textContent).toContain("Not paired");
    expect(
      card.querySelector('[data-testid="extension-pairing-code"]'),
    ).toBeNull();
  });

  it("routes Settings search queries for pairing and browser to the Browser Extensions tab without duplicates", async () => {
    await act(async () => {
      root.render(<Settings {...settingsProps()} />);
    });

    const input = container.querySelector('input[aria-label="Search settings"]');
    const setValue = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    ).set;

    for (const query of ["pairing", "browser"]) {
      await act(async () => {
        input.focus();
        setValue.call(input, query);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      const results = Array.from(
        container.querySelectorAll("nav button"),
      ).filter((btn) => btn.textContent.includes("Browser Extensions"));
      // Expect one sidebar tab button plus one search result row (never two search rows).
      expect(results).toHaveLength(2);
      const searchResult = results[0];
      expect(searchResult.textContent).toContain("Browser Extensions");
      expect(searchResult.textContent).not.toContain("About & Feedback");
    }

    const searchResult = Array.from(
      container.querySelectorAll("nav button"),
    ).find((btn) => btn.textContent.includes("Browser Extensions"));
    await act(async () => {
      searchResult.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    });
    await flushPromises();
    expect(
      container.querySelector('[data-setting-key="browser-extensions"]'),
    ).not.toBeNull();
  });

  it("deep-links focusSettingKey='browser-extensions' straight to the new tab", async () => {
    const onFocusSettingConsumed = vi.fn();
    await act(async () => {
      root.render(
        <Settings
          {...settingsProps({
            focusSettingKey: "browser-extensions",
            onFocusSettingConsumed,
          })}
        />,
      );
    });
    await flushPromises();

    expect(container.querySelector("h2")?.textContent.trim()).toBe(
      "Browser Extensions",
    );
    expect(
      container.querySelector('[data-setting-key="browser-extensions"]'),
    ).not.toBeNull();
    expect(onFocusSettingConsumed).toHaveBeenCalled();
  });
});
