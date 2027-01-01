// @vitest-environment jsdom
import { act } from "react";
import React from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Settings, { SETTINGS_DEFAULTS } from "../Settings.jsx";
import {
  UI_INTERFACE_SIZE_STOPS,
  UI_ZOOM_DEFAULT_MODE,
  UI_ZOOM_MAX,
  UI_ZOOM_MIN,
  UI_ZOOM_MODE_AUTO,
  UI_ZOOM_MODE_MANUAL,
  UI_ZOOM_MODE_STORAGE_KEY,
  UI_ZOOM_STEP,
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
  getExtensionPairingStatus: vi.fn(),
  createExtensionPairingCode: vi.fn(),
  revokeExtensionPairing: vi.fn(),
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

async function clickTab(label) {
  const tab = Array.from(container.querySelectorAll("button")).find(
    (button) => button.textContent.trim() === label,
  );
  expect(tab).toBeTruthy();
  await act(async () => {
    tab.click();
  });
}

function interfaceSection() {
  const section = container.querySelector('[data-setting-key="interface-size"]');
  expect(section).not.toBeNull();
  return section;
}

function interfaceSlider() {
  const slider = interfaceSection().querySelector('input[type="range"]');
  expect(slider).not.toBeNull();
  return slider;
}

function interfaceReadout() {
  const readout = interfaceSection().querySelector(
    '[data-testid="interface-size-readout"]',
  );
  expect(readout).not.toBeNull();
  return readout;
}

function interfaceButtons() {
  const section = interfaceSection();
  return Array.from(section.querySelectorAll("button")).filter((button) =>
    /^\d+%$/.test(button.textContent.trim()),
  );
}

function modeButton(label) {
  const section = interfaceSection();
  const button = Array.from(section.querySelectorAll("button")).find(
    (item) => item.textContent.trim() === label,
  );
  expect(button).toBeTruthy();
  return button;
}

function resetButton() {
  const button = Array.from(container.querySelectorAll("button")).find(
    (item) => item.textContent.trim() === "Reset to Default",
  );
  expect(button).toBeTruthy();
  return button;
}

const nativeInputValueSetter = Object.getOwnPropertyDescriptor(
  HTMLInputElement.prototype,
  "value",
).set;

async function setSliderValue(input, value) {
  await act(async () => {
    nativeInputValueSetter.call(input, String(value));
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function beginSliderDrag(input) {
  await act(async () => {
    input.dispatchEvent(new Event("pointerdown", { bubbles: true }));
  });
}

async function dispatchWindowEvent(name) {
  await act(async () => {
    window.dispatchEvent(new Event(name));
  });
}

async function pressSliderKey(slider, key) {
  const event = new KeyboardEvent("keydown", {
    key,
    bubbles: true,
    cancelable: true,
  });
  await act(async () => {
    slider.dispatchEvent(event);
  });
  return event;
}

describe("Settings Appearance interface size", () => {
  it("renders a 50-300% slider with an exact readout and clickable major stops", async () => {
    await act(async () => {
      root.render(<Settings {...settingsProps()} />);
    });
    await clickTab("Appearance");

    const slider = interfaceSlider();
    expect(slider.getAttribute("min")).toBe(String(UI_ZOOM_MIN));
    expect(slider.getAttribute("max")).toBe(String(UI_ZOOM_MAX));
    expect(slider.getAttribute("step")).toBe(String(UI_ZOOM_STEP));
    expect(slider.value).toBe("100");
    expect(slider.getAttribute("aria-label")).toBe("Interface size");
    expect(slider.getAttribute("aria-valuetext")).toBe("100%");
    expect(interfaceReadout().textContent.trim()).toBe("100%");

    const buttons = interfaceButtons();
    expect(buttons.map((button) => button.textContent.trim())).toEqual(
      UI_INTERFACE_SIZE_STOPS.map((stop) => `${stop}%`),
    );
    expect(
      buttons.map((button) => button.getAttribute("aria-pressed")),
    ).toEqual(["false", "true", "false", "false", "false", "false"]);
    expect(modeButton("Auto").getAttribute("aria-pressed")).toBe("true");
    expect(modeButton("Manual").getAttribute("aria-pressed")).toBe("false");
  });

  it("previews pointer drags locally and commits once on release outside the slider", async () => {
    await act(async () => {
      root.render(<Settings {...settingsProps()} />);
    });
    await clickTab("Appearance");
    const slider = interfaceSlider();

    await beginSliderDrag(slider);
    await setSliderValue(slider, 150);
    expect(interfaceReadout().textContent.trim()).toBe("150%");
    expect(slider.value).toBe("150");
    expect(slider.getAttribute("aria-valuetext")).toBe("150%");
    expect(interfaceButtons()[2].getAttribute("aria-pressed")).toBe("true");
    expect(localStorage.getItem(UI_ZOOM_STORAGE_KEY)).toBeNull();
    expect(localStorage.getItem(UI_ZOOM_MODE_STORAGE_KEY)).toBeNull();

    await setSliderValue(slider, 130);
    expect(interfaceReadout().textContent.trim()).toBe("130%");
    expect(slider.value).toBe("130");
    expect(slider.getAttribute("aria-valuetext")).toBe("130%");
    expect(interfaceButtons()[2].getAttribute("aria-pressed")).toBe("false");
    expect(localStorage.getItem(UI_ZOOM_STORAGE_KEY)).toBeNull();
    expect(modeButton("Auto").getAttribute("aria-pressed")).toBe("true");

    await act(async () => {
      document.body.dispatchEvent(new Event("pointerup", { bubbles: true }));
    });
    expect(localStorage.getItem(UI_ZOOM_STORAGE_KEY)).toBe("130");
    expect(localStorage.getItem(UI_ZOOM_MODE_STORAGE_KEY)).toBe(
      UI_ZOOM_MODE_MANUAL,
    );
    expect(modeButton("Manual").getAttribute("aria-pressed")).toBe("true");
    expect(modeButton("Auto").getAttribute("aria-pressed")).toBe("false");
    expect(interfaceReadout().textContent.trim()).toBe("130%");
    expect(slider.value).toBe("130");
  });

  it("commits a pending drag on mouseup, touchend, or blur", async () => {
    await act(async () => {
      root.render(<Settings {...settingsProps()} />);
    });
    await clickTab("Appearance");
    const slider = interfaceSlider();

    await beginSliderDrag(slider);
    await setSliderValue(slider, 120);
    await dispatchWindowEvent("blur");
    expect(localStorage.getItem(UI_ZOOM_STORAGE_KEY)).toBe("120");
    expect(localStorage.getItem(UI_ZOOM_MODE_STORAGE_KEY)).toBe(
      UI_ZOOM_MODE_MANUAL,
    );

    await act(async () => {
      slider.dispatchEvent(new Event("mousedown", { bubbles: true }));
    });
    await setSliderValue(slider, 140);
    expect(localStorage.getItem(UI_ZOOM_STORAGE_KEY)).toBe("120");
    await act(async () => {
      document.body.dispatchEvent(new Event("mouseup", { bubbles: true }));
    });
    expect(localStorage.getItem(UI_ZOOM_STORAGE_KEY)).toBe("140");

    await beginSliderDrag(slider);
    await setSliderValue(slider, 160);
    expect(localStorage.getItem(UI_ZOOM_STORAGE_KEY)).toBe("140");
    await dispatchWindowEvent("touchend");
    expect(localStorage.getItem(UI_ZOOM_STORAGE_KEY)).toBe("160");
    expect(interfaceReadout().textContent.trim()).toBe("160%");
  });

  it("keeps keyboard steps when the pointer is still held down", async () => {
    await act(async () => {
      root.render(<Settings {...settingsProps()} />);
    });
    await clickTab("Appearance");
    const slider = interfaceSlider();

    await beginSliderDrag(slider);
    await setSliderValue(slider, 150);
    expect(interfaceReadout().textContent.trim()).toBe("150%");

    await pressSliderKey(slider, "ArrowRight");
    expect(localStorage.getItem(UI_ZOOM_STORAGE_KEY)).toBe("160");
    expect(interfaceReadout().textContent.trim()).toBe("160%");
    expect(slider.value).toBe("160");

    await act(async () => {
      document.body.dispatchEvent(new Event("pointerup", { bubbles: true }));
    });
    expect(localStorage.getItem(UI_ZOOM_STORAGE_KEY)).toBe("160");
    expect(interfaceReadout().textContent.trim()).toBe("160%");
    expect(slider.value).toBe("160");
    expect(modeButton("Manual").getAttribute("aria-pressed")).toBe("true");
  });

  it("commits a major stop immediately, switches to Manual, and leaves editor font size alone", async () => {
    await act(async () => {
      root.render(<Settings {...settingsProps()} />);
    });
    await clickTab("Appearance");
    const [, , stop150] = interfaceButtons();
    await act(async () => {
      stop150.click();
    });

    expect(localStorage.getItem(UI_ZOOM_STORAGE_KEY)).toBe("150");
    expect(localStorage.getItem(UI_ZOOM_MODE_STORAGE_KEY)).toBe(
      UI_ZOOM_MODE_MANUAL,
    );
    expect(localStorage.getItem("lexicon:fontSize")).toBeNull();
    expect(stop150.getAttribute("aria-pressed")).toBe("true");
    expect(interfaceButtons()[1].getAttribute("aria-pressed")).toBe("false");
    expect(modeButton("Manual").getAttribute("aria-pressed")).toBe("true");
    expect(modeButton("Auto").getAttribute("aria-pressed")).toBe("false");
    expect(interfaceReadout().textContent.trim()).toBe("150%");
    expect(interfaceSlider().value).toBe("150");

    const stop300 = interfaceButtons()[5];
    await act(async () => {
      stop300.click();
    });
    expect(localStorage.getItem(UI_ZOOM_STORAGE_KEY)).toBe("300");
    expect(interfaceReadout().textContent.trim()).toBe("300%");
    expect(stop300.getAttribute("aria-pressed")).toBe("true");

    const stop50 = interfaceButtons()[0];
    await act(async () => {
      stop50.click();
    });
    expect(localStorage.getItem(UI_ZOOM_STORAGE_KEY)).toBe("50");
    expect(interfaceReadout().textContent.trim()).toBe("50%");
    expect(stop50.getAttribute("aria-pressed")).toBe("true");
  });

  it("shows the exact Auto percentage when it is not a major stop and keeps Reset disabled", async () => {
    localStorage.setItem(UI_ZOOM_STORAGE_KEY, "130");
    localStorage.setItem(UI_ZOOM_MODE_STORAGE_KEY, UI_ZOOM_MODE_AUTO);
    await act(async () => {
      root.render(<Settings {...settingsProps()} />);
    });
    await clickTab("Appearance");

    expect(modeButton("Auto").getAttribute("aria-pressed")).toBe("true");
    expect(interfaceReadout().textContent.trim()).toBe("130%");
    expect(interfaceSlider().value).toBe("130");
    expect(interfaceSlider().getAttribute("aria-valuetext")).toBe("130%");
    expect(
      interfaceButtons().every(
        (button) => button.getAttribute("aria-pressed") === "false",
      ),
    ).toBe(true);
    expect(resetButton().disabled).toBe(true);
  });

  it("loads a stored interface size and follows external zoom changes including non-stop values", async () => {
    localStorage.setItem(UI_ZOOM_STORAGE_KEY, "130");
    localStorage.setItem(UI_ZOOM_MODE_STORAGE_KEY, UI_ZOOM_MODE_MANUAL);
    await act(async () => {
      root.render(<Settings {...settingsProps()} />);
    });
    await clickTab("Appearance");
    expect(modeButton("Manual").getAttribute("aria-pressed")).toBe("true");
    expect(interfaceReadout().textContent.trim()).toBe("130%");
    expect(interfaceSlider().value).toBe("130");
    expect(
      interfaceButtons().every(
        (button) => button.getAttribute("aria-pressed") === "false",
      ),
    ).toBe(true);

    await act(async () => {
      setUiZoom(150);
    });
    expect(interfaceReadout().textContent.trim()).toBe("150%");
    expect(interfaceSlider().value).toBe("150");
    expect(interfaceButtons()[2].getAttribute("aria-pressed")).toBe("true");

    await act(async () => {
      setUiZoom(110);
    });
    expect(interfaceReadout().textContent.trim()).toBe("110%");
    expect(interfaceSlider().value).toBe("110");
    expect(interfaceSlider().getAttribute("aria-valuetext")).toBe("110%");
    expect(
      interfaceButtons().every(
        (button) => button.getAttribute("aria-pressed") === "false",
      ),
    ).toBe(true);
  });

  it("commits keyboard steps immediately and supports Home, End, PageUp, and PageDown", async () => {
    await act(async () => {
      root.render(<Settings {...settingsProps()} />);
    });
    await clickTab("Appearance");
    const slider = interfaceSlider();
    slider.focus();

    const right = await pressSliderKey(slider, "ArrowRight");
    expect(right.defaultPrevented).toBe(true);
    expect(localStorage.getItem(UI_ZOOM_STORAGE_KEY)).toBe("110");
    expect(localStorage.getItem(UI_ZOOM_MODE_STORAGE_KEY)).toBe(
      UI_ZOOM_MODE_MANUAL,
    );
    expect(interfaceReadout().textContent.trim()).toBe("110%");
    expect(slider.value).toBe("110");

    await pressSliderKey(slider, "ArrowLeft");
    expect(localStorage.getItem(UI_ZOOM_STORAGE_KEY)).toBe("100");
    expect(interfaceReadout().textContent.trim()).toBe("100%");

    await pressSliderKey(slider, "PageUp");
    expect(localStorage.getItem(UI_ZOOM_STORAGE_KEY)).toBe("150");
    expect(interfaceReadout().textContent.trim()).toBe("150%");
    expect(interfaceButtons()[2].getAttribute("aria-pressed")).toBe("true");

    await pressSliderKey(slider, "PageDown");
    expect(localStorage.getItem(UI_ZOOM_STORAGE_KEY)).toBe("100");
    expect(interfaceReadout().textContent.trim()).toBe("100%");

    await pressSliderKey(slider, "End");
    expect(localStorage.getItem(UI_ZOOM_STORAGE_KEY)).toBe("300");
    expect(interfaceReadout().textContent.trim()).toBe("300%");
    expect(interfaceButtons()[5].getAttribute("aria-pressed")).toBe("true");

    await pressSliderKey(slider, "Home");
    expect(localStorage.getItem(UI_ZOOM_STORAGE_KEY)).toBe("50");
    expect(interfaceReadout().textContent.trim()).toBe("50%");
    expect(interfaceButtons()[0].getAttribute("aria-pressed")).toBe("true");
  });

  it("enables Reset to Default when only the interface size changed and resets it", async () => {
    localStorage.setItem(UI_ZOOM_STORAGE_KEY, "150");
    const onResetDefaults = vi.fn();
    await act(async () => {
      root.render(
        <Settings {...settingsProps({ onResetDefaults })} />,
      );
    });
    await clickTab("Appearance");

    const reset = resetButton();
    expect(reset.disabled).toBe(false);

    await act(async () => {
      reset.click();
    });
    expect(onResetDefaults).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(UI_ZOOM_STORAGE_KEY)).toBeNull();
    expect(localStorage.getItem(UI_ZOOM_MODE_STORAGE_KEY)).toBe(
      UI_ZOOM_DEFAULT_MODE,
    );
    expect(reset.disabled).toBe(true);
    expect(interfaceReadout().textContent.trim()).toBe("100%");
    expect(interfaceSlider().value).toBe("100");
    expect(modeButton("Auto").getAttribute("aria-pressed")).toBe("true");
  });

  it("enables Reset to Default when only the DOCX author changed", async () => {
    await act(async () => {
      root.render(<Settings {...settingsProps({ docxAuthor: "Dana" })} />);
    });
    expect(resetButton().disabled).toBe(false);

    await act(async () => {
      root.render(<Settings {...settingsProps({ docxAuthor: "  " })} />);
    });
    expect(resetButton().disabled).toBe(true);
  });

  it("switches between Auto and Manual and lets a stop return to Manual", async () => {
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
    expect(interfaceReadout().textContent.trim()).toBe("100%");

    await act(async () => {
      modeButton("Auto").click();
    });
    expect(localStorage.getItem(UI_ZOOM_MODE_STORAGE_KEY)).toBe(
      UI_ZOOM_MODE_AUTO,
    );
    expect(modeButton("Auto").getAttribute("aria-pressed")).toBe("true");
    expect(modeButton("Manual").getAttribute("aria-pressed")).toBe("false");

    const stop150 = interfaceButtons()[2];
    await act(async () => {
      stop150.click();
    });
    expect(localStorage.getItem(UI_ZOOM_STORAGE_KEY)).toBe("150");
    expect(localStorage.getItem(UI_ZOOM_MODE_STORAGE_KEY)).toBe(
      UI_ZOOM_MODE_MANUAL,
    );
    expect(modeButton("Manual").getAttribute("aria-pressed")).toBe("true");
    expect(interfaceReadout().textContent.trim()).toBe("150%");
    expect(interfaceSlider().value).toBe("150");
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
      "editor-width",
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

function editorWidthSection() {
  const section = container.querySelector('[data-setting-key="editor-width"]');
  expect(section).not.toBeNull();
  return section;
}

function editorWidthButtons() {
  return Array.from(editorWidthSection().querySelectorAll("button"));
}

function editorWidthHighlight() {
  const highlight = editorWidthSection().querySelector('[aria-hidden="true"]');
  expect(highlight).not.toBeNull();
  return highlight;
}

describe("Settings Appearance editor width control", () => {
  it("renders Narrow, Standard, Wide, and Full with screen-only helper text", async () => {
    await act(async () => {
      root.render(<Settings {...settingsProps()} />);
    });
    await clickTab("Appearance");

    const buttons = editorWidthButtons();
    expect(buttons.map((button) => button.textContent.trim())).toEqual([
      "Narrow",
      "Standard",
      "Wide",
      "Full",
    ]);
    expect(buttons.map((button) => button.getAttribute("aria-pressed"))).toEqual([
      "false",
      "true",
      "false",
      "false",
    ]);
    const copy = editorWidthSection().textContent;
    expect(copy).toMatch(/on screen/i);
    expect(copy).toMatch(/print/i);
    expect(copy).toContain("PDF");
    expect(copy).toContain("DOCX");
  });

  it("calls onEditorWidthChange with each preset id", async () => {
    const onEditorWidthChange = vi.fn();
    await act(async () => {
      root.render(
        <Settings {...settingsProps({ onEditorWidthChange })} />,
      );
    });
    await clickTab("Appearance");

    for (const label of ["Narrow", "Standard", "Wide", "Full"]) {
      const button = editorWidthButtons().find(
        (item) => item.textContent.trim() === label,
      );
      expect(button).toBeTruthy();
      await act(async () => {
        button.click();
      });
    }
    expect(onEditorWidthChange.mock.calls.map(([id]) => id)).toEqual([
      "narrow",
      "standard",
      "wide",
      "full",
    ]);
  });

  it("moves the highlight for a valid prop and falls back to Standard for an invalid value", async () => {
    await act(async () => {
      root.render(
        <Settings {...settingsProps({ editorWidth: "wide" })} />,
      );
    });
    await clickTab("Appearance");
    expect(
      editorWidthButtons().map((button) => button.getAttribute("aria-pressed")),
    ).toEqual(["false", "false", "true", "false"]);
    expect(editorWidthHighlight().style.transform).toBe("translateX(200%)");
    expect(resetButton().disabled).toBe(false);

    await act(async () => {
      root.render(
        <Settings {...settingsProps({ editorWidth: "bogus" })} />,
      );
    });
    expect(
      editorWidthButtons().map((button) => button.getAttribute("aria-pressed")),
    ).toEqual(["false", "true", "false", "false"]);
    expect(editorWidthHighlight().style.transform).toBe("translateX(100%)");
    expect(resetButton().disabled).toBe(true);
  });

  it("enables Reset to Default when editor width differs and calls the reset handler", async () => {
    const onResetDefaults = vi.fn();
    await act(async () => {
      root.render(<Settings {...settingsProps({ onResetDefaults })} />);
    });
    await clickTab("Appearance");
    expect(resetButton().disabled).toBe(true);

    await act(async () => {
      root.render(
        <Settings
          {...settingsProps({ editorWidth: "wide", onResetDefaults })}
        />,
      );
    });
    expect(resetButton().disabled).toBe(false);
    await act(async () => {
      resetButton().click();
    });
    expect(onResetDefaults).toHaveBeenCalledTimes(1);
  });

  it("jumps to Appearance and highlights Editor Width from Settings search", async () => {
    await act(async () => {
      root.render(<Settings {...settingsProps()} />);
    });

    for (const query of ["editor width", "line length"]) {
      await searchFor(query);
      await selectSearchResult("Editor Width");

      expect(container.querySelector("h2").textContent.trim()).toBe(
        "Appearance",
      );
      const control = editorWidthSection();
      expect(control.className).toContain("ring-2");
      expect(control.className).toContain("bg-[rgba(31,108,159,0.22)]");
      const lineSpacing = container.querySelector(
        '[data-setting-key="line-spacing"]',
      );
      expect(lineSpacing.className).not.toContain("ring-2");
    }
  });
});
