// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import Settings, { SETTINGS_DEFAULTS, safeReleaseUrl } from "../Settings.jsx";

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

const RELEASES_URL = "https://github.com/AashishH15/Lexicon/releases";

let container;
let root;
let originalFetch;

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  originalFetch = globalThis.fetch;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  globalThis.fetch = originalFetch;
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

function findButtonByText(text, rootEl = container) {
  return Array.from(rootEl.querySelectorAll("button")).find(
    (btn) => btn.textContent.trim() === text,
  );
}

async function flushPromises() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe("safeReleaseUrl", () => {
  it("allows valid HTTPS GitHub release URLs for AashishH15/Lexicon", () => {
    const validUrls = [
      "https://github.com/AashishH15/Lexicon/releases/tag/v0.11.0",
      "https://github.com/AashishH15/Lexicon/releases",
      "https://github.com/aashishh15/lexicon/releases/tag/v0.11.0-beta.1",
      "https://github.com/AashishH15/Lexicon/releases/latest",
      "https://github.com/AashishH15/Lexicon/releases/download/v0.11.0/Lexicon.exe",
    ];
    for (const url of validUrls) {
      expect(safeReleaseUrl(url, "v0.9.0")).toBe(url);
    }
    expect(
      safeReleaseUrl(
        "https://github.com:443/AashishH15/Lexicon/releases/tag/v0.11.0",
        "v0.9.0",
      ),
    ).toBe("https://github.com/AashishH15/Lexicon/releases/tag/v0.11.0");
  });

  it("rejects untrusted schemes, hosts, paths, authority tricks, traversal, and whitespace", () => {
    const rejectedUrls = [
      "http://github.com/AashishH15/Lexicon/releases/tag/v0.11.0",
      "https://evil.example/AashishH15/Lexicon/releases/tag/v0.11.0",
      "https://github.com.evil.example/AashishH15/Lexicon/releases/tag/v0.11.0",
      "https://github.com./AashishH15/Lexicon/releases/tag/v0.11.0",
      "https://github.com:8443/AashishH15/Lexicon/releases/tag/v0.11.0",
      "https://github.com/OtherOwner/OtherRepo/releases/tag/v1",
      "https://github.com/AashishH15/Lexicon-fork/releases/tag/v1",
      "https://github.com/AashishH15/Lexicon/issues/1",
      "https://github.com/AashishH15/Lexicon/releases-evil/latest",
      "https://github.com/AashishH15/Lexicon/../../OtherOwner/Repo",
      "https://github.com/AashishH15/Lexicon/releases/tag/v1/../v2",
      "https://github.com/AashishH15/Lexicon/releases/tag/v1/./v2",
      "https://github.com/AashishH15/Lexicon/releases/tag/%2e%2e/v2",
      "https://github.com/AashishH15/Lexicon/releases/tag/%2E%2E/v2",
      "https://github.com/AashishH15/Lexicon/releases/tag/v1%2f..%2f..%2fother",
      "https://github.com/AashishH15/Lexicon/releases/tag/v1%5c..%5cother",
      "https://github.com/AashishH15/Lexicon/releases/tag/v1\\evil",
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "https://user@github.com/AashishH15/Lexicon/releases",
      "https://user:pass@github.com/AashishH15/Lexicon/releases",
      " https://github.com/AashishH15/Lexicon/releases/tag/v0.11.0",
      "https://github.com/AashishH15/Lexicon/releases/tag/v0.11.0\n",
      "not-a-url",
      "",
      null,
      undefined,
      123,
    ];

    for (const url of rejectedUrls) {
      expect(safeReleaseUrl(url, "v0.11.0")).toBe(
        `${RELEASES_URL}/tag/v0.11.0`,
      );
      expect(safeReleaseUrl(url, "../../other")).toBe(RELEASES_URL);
    }
  });

  it("builds a tag URL only for safe single-segment tag names", () => {
    expect(safeReleaseUrl(undefined, "v0.11.0")).toBe(
      `${RELEASES_URL}/tag/v0.11.0`,
    );
    expect(safeReleaseUrl(null, "v0.11.0-beta.1")).toBe(
      `${RELEASES_URL}/tag/v0.11.0-beta.1`,
    );
    expect(safeReleaseUrl("", "v1.0.0+build.1")).toBe(
      `${RELEASES_URL}/tag/v1.0.0%2Bbuild.1`,
    );

    const badTags = [
      "../../other",
      "v1?x=1#y",
      "v1/sub",
      "v1\\sub",
      "v1\nfoo",
      "..",
      ".",
      "v1..2",
      "v1%2f..",
      " v0.11.0",
      "v0.11.0 ",
      "",
      null,
      undefined,
      42,
    ];
    for (const tag of badTags) {
      expect(safeReleaseUrl(undefined, tag)).toBe(RELEASES_URL);
    }
  });
});

describe("Settings Previous Releases click handler", () => {
  it("opens the safe fallback URL when a release row has a poisoned html_url", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => [
        {
          id: 1,
          tag_name: "v0.11.0",
          name: "v0.11.0 — Poisoned release",
          html_url: "https://evil.example/phish",
          prerelease: false,
        },
        {
          id: 2,
          tag_name: "../../other",
          name: "Unsafe tag release",
          html_url: "javascript:alert(1)",
          prerelease: false,
        },
        {
          id: 3,
          tag_name: "v0.10.2",
          name: "v0.10.2 — Valid release",
          html_url: "https://github.com/AashishH15/Lexicon/releases/tag/v0.10.2",
          prerelease: false,
        },
      ],
    });

    await act(async () => {
      root.render(<Settings {...settingsProps()} />);
    });
    await act(async () => {
      findButtonByText("About & Feedback", container.querySelector("nav"))?.click();
    });
    await act(async () => {
      container
        .querySelector('button[aria-label="Toggle previous release versions list"]')
        ?.click();
    });
    await flushPromises();

    const poisonedRow = Array.from(container.querySelectorAll("button")).find(
      (btn) => btn.textContent.includes("v0.11.0"),
    );
    const unsafeTagRow = Array.from(container.querySelectorAll("button")).find(
      (btn) => btn.textContent.includes("../../other"),
    );
    const validRow = Array.from(container.querySelectorAll("button")).find(
      (btn) => btn.textContent.includes("v0.10.2"),
    );

    expect(poisonedRow).toBeDefined();
    expect(unsafeTagRow).toBeDefined();
    expect(validRow).toBeDefined();

    await act(async () => {
      poisonedRow.click();
      unsafeTagRow.click();
      validRow.click();
    });

    expect(api.openExternalUrl).toHaveBeenNthCalledWith(
      1,
      "https://github.com/AashishH15/Lexicon/releases/tag/v0.11.0",
    );
    expect(api.openExternalUrl).toHaveBeenNthCalledWith(
      2,
      "https://github.com/AashishH15/Lexicon/releases",
    );
    expect(api.openExternalUrl).toHaveBeenNthCalledWith(
      3,
      "https://github.com/AashishH15/Lexicon/releases/tag/v0.10.2",
    );
  });
});
