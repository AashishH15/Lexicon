// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import Settings from "../Settings.jsx";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function makeProps(overrides = {}) {
  const noop = () => {};
  return {
    open: true,
    language: "en-US",
    onLanguageChange: noop,
    fontSize: 16,
    onFontSizeChange: noop,
    lineSpacing: 1.6,
    onLineSpacingChange: noop,
    focusMode: false,
    onFocusModeChange: noop,
    proseScanEnabled: true,
    onProseScanChange: noop,
    betaOptIn: false,
    onBetaOptInChange: noop,
    docxAuthor: "Lex",
    onDocxAuthorChange: noop,
    editorWidth: "standard",
    onEditorWidthChange: noop,
    typographyPreset: "default",
    onTypographyPresetChange: noop,
    paperTexture: "plain-white",
    onPaperTextureChange: noop,
    readingMode: "off",
    onReadingModeChange: noop,
    shortcuts: {},
    onShortcutChange: noop,
    onResetShortcut: noop,
    onResetAllShortcuts: noop,
    onResetDefaults: noop,
    onCheckForUpdates: noop,
    updateState: { status: "idle" },
    onClose: noop,
    focusSettingKey: null,
    onFocusSettingConsumed: noop,
    initialAiStatus: null,
    userDictionary: [],
    onAddWord: noop,
    onRemoveWord: noop,
    documentHistory: [],
    transformHistory: [],
    autoDraftMode: false,
    onAutoDraftModeChange: noop,
    onManualSave: noop,
    onRestoreDraft: noop,
    onReapplyTransform: noop,
    onToggleDraftLock: noop,
    onToggleTransformLock: noop,
    onClearDrafts: noop,
    onClearTransforms: noop,
    continueLength: "auto",
    onContinueLengthChange: noop,
    continueAuto: false,
    onContinueAutoChange: noop,
    continueIdleSeconds: 10,
    onContinueIdleSecondsChange: noop,
    continueTemperature: "balanced",
    onContinueTemperatureChange: noop,
    ...overrides,
  };
}

async function openAiGenerations(container) {
  const historyTab = Array.from(container.querySelectorAll("button")).find(
    (button) => button.textContent.trim() === "History & Drafts",
  );
  expect(historyTab).not.toBe(undefined);
  await act(async () => {
    historyTab.click();
  });
  const aiGenTab = Array.from(container.querySelectorAll("button")).find(
    (button) => button.textContent.includes("AI Generations"),
  );
  expect(aiGenTab).not.toBe(undefined);
  await act(async () => {
    aiGenTab.click();
  });
}

describe("Settings AI Generations Continue entries", () => {
  let container;
  let root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
    });
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it("renders Insert for Continue entries and Apply for Rewrite entries", async () => {
    const continueEntry = {
      id: 2,
      type: "transform",
      tool: "Continue",
      mode: "insert",
      sourceText: "Draft sentence.",
      resultText: " and clear structure.",
      from: 16,
      to: 16,
      timestamp: Date.now(),
      locked: false,
    };
    const rewriteEntry = {
      id: 1,
      type: "transform",
      tool: "Rewrite",
      sourceText: "Old text.",
      resultText: "New text.",
      from: 1,
      to: 10,
      timestamp: Date.now() - 1000,
      locked: false,
    };
    const onReapplyTransform = vi.fn();
    const onToggleTransformLock = vi.fn();

    await act(async () => {
      root.render(
        <Settings
          {...makeProps({
            transformHistory: [continueEntry, rewriteEntry],
            onReapplyTransform,
            onToggleTransformLock,
          })}
        />,
      );
    });
    await openAiGenerations(container);

    const insertBtn = container.querySelector('button[aria-label="Insert at cursor"]');
    const applyBtn = container.querySelector('button[aria-label="Re-apply to editor"]');
    expect(insertBtn).not.toBe(null);
    expect(insertBtn.textContent.trim()).toBe("Insert");
    expect(applyBtn).not.toBe(null);
    expect(applyBtn.textContent.trim()).toBe("Apply");

    await act(async () => {
      insertBtn.click();
    });
    expect(onReapplyTransform).toHaveBeenCalledWith(continueEntry);

    const copyButtons = container.querySelectorAll('button[aria-label="Copy output"]');
    await act(async () => {
      copyButtons[0].click();
    });
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(" and clear structure.");

    const lockButtons = container.querySelectorAll('button[aria-label="Lock this generation"]');
    await act(async () => {
      lockButtons[0].click();
    });
    expect(onToggleTransformLock).toHaveBeenCalledWith(continueEntry.id);
  });

  it("filters Continue entries across tool, input context, and output text", async () => {
    const continueEntry = {
      id: 10,
      type: "transform",
      tool: "Continue",
      mode: "insert",
      sourceText: "Unique context phrase.",
      resultText: " Unique generated tail.",
      from: 23,
      to: 23,
      timestamp: Date.now(),
      locked: false,
    };
    await act(async () => {
      root.render(
        <Settings
          {...makeProps({
            transformHistory: [continueEntry],
          })}
        />,
      );
    });
    await openAiGenerations(container);

    const search = container.querySelector('input[aria-label="Search history"]');
    const setValue = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    ).set;

    for (const term of ["continue", "unique context", "generated tail"]) {
      await act(async () => {
        setValue.call(search, term);
        search.dispatchEvent(new Event("input", { bubbles: true }));
      });
      expect(container.querySelector('button[aria-label="Insert at cursor"]')).not.toBe(
        null,
      );
    }

    await act(async () => {
      setValue.call(search, "no-such-match");
      search.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(container.textContent).toContain("No generations match your search.");
  });
});
