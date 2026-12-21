// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { setZoomMock, windowMock } = vi.hoisted(() => ({
  setZoomMock: vi.fn(() => Promise.resolve()),
  windowMock: {
    innerSize: vi.fn(),
    scaleFactor: vi.fn(),
    isMaximized: vi.fn(),
    isFullscreen: vi.fn(),
    onResized: vi.fn(),
  },
}));

vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({ setZoom: setZoomMock }),
}));

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => windowMock,
}));

import {
  UI_AUTO_ZOOM_MAX,
  UI_AUTO_ZOOM_MIN,
  UI_AUTO_ZOOM_TARGET_WIDTH,
  UI_INTERFACE_SIZE_PRESETS,
  UI_ZOOM_DEFAULT,
  UI_ZOOM_DEFAULT_MODE,
  UI_ZOOM_MAX,
  UI_ZOOM_MIN,
  UI_ZOOM_MODE_AUTO,
  UI_ZOOM_MODE_MANUAL,
  UI_ZOOM_MODE_STORAGE_KEY,
  UI_ZOOM_STEP,
  UI_ZOOM_STORAGE_KEY,
  computeAutoZoom,
  createWheelZoomAccumulator,
  getUiZoomState,
  installUiZoom,
  loadUiZoom,
  loadUiZoomMode,
  normalizeUiZoom,
  resetUiZoom,
  resetUiZoomToDefaults,
  saveUiZoom,
  saveUiZoomMode,
  setUiZoom,
  setUiZoomMode,
  stepUiZoom,
  subscribeUiZoom,
  zoomShortcutAction,
} from "../uiZoom.js";

function setMockWindow(
  logicalWidth,
  { scaleFactor = 1, maximized = false, fullscreen = false } = {},
) {
  windowMock.innerSize.mockResolvedValue({
    width: logicalWidth * scaleFactor,
    height: 800 * scaleFactor,
  });
  windowMock.scaleFactor.mockResolvedValue(scaleFactor);
  windowMock.isMaximized.mockResolvedValue(maximized);
  windowMock.isFullscreen.mockResolvedValue(fullscreen);
}

async function settleAsync() {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function captureResizeHandler() {
  const holder = { current: null };
  windowMock.onResized.mockImplementation((handler) => {
    holder.current = handler;
    return Promise.resolve(() => {});
  });
  return holder;
}

function makeKeyEvent(overrides = {}) {
  return new KeyboardEvent("keydown", {
    bubbles: true,
    cancelable: true,
    ...overrides,
  });
}

describe("UI zoom persistence", () => {
  let cleanup;

  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    setZoomMock.mockResolvedValue(undefined);
    setMockWindow(1280);
    windowMock.onResized.mockResolvedValue(() => {});
    window.__TAURI_INTERNALS__ = {};
    cleanup = null;
  });

  afterEach(() => {
    if (cleanup) cleanup();
    delete window.__TAURI_INTERNALS__;
  });

  it("loads 100% when no zoom is stored", () => {
    expect(loadUiZoom()).toBe(UI_ZOOM_DEFAULT);
  });

  it("loads and saves the stored zoom percentage", () => {
    localStorage.setItem(UI_ZOOM_STORAGE_KEY, "150");
    expect(loadUiZoom()).toBe(150);

    expect(saveUiZoom(180)).toBe(180);
    expect(localStorage.getItem(UI_ZOOM_STORAGE_KEY)).toBe("180");
  });

  it("normalizes invalid values to the default and clamps to 50-300%", () => {
    expect(normalizeUiZoom("")).toBe(UI_ZOOM_DEFAULT);
    expect(normalizeUiZoom("not-a-number")).toBe(UI_ZOOM_DEFAULT);
    expect(normalizeUiZoom(null)).toBe(UI_ZOOM_DEFAULT);
    expect(normalizeUiZoom(Number.NaN)).toBe(UI_ZOOM_DEFAULT);
    expect(normalizeUiZoom(10)).toBe(UI_ZOOM_MIN);
    expect(normalizeUiZoom(999)).toBe(UI_ZOOM_MAX);
    expect(normalizeUiZoom(125.6)).toBe(126);

    localStorage.setItem(UI_ZOOM_STORAGE_KEY, "bogus");
    expect(loadUiZoom()).toBe(UI_ZOOM_DEFAULT);
    localStorage.setItem(UI_ZOOM_STORAGE_KEY, "25");
    expect(loadUiZoom()).toBe(UI_ZOOM_MIN);
    localStorage.setItem(UI_ZOOM_STORAGE_KEY, "450");
    expect(loadUiZoom()).toBe(UI_ZOOM_MAX);
  });

  it("steps zoom by 10% within the 50-300% bounds", () => {
    expect(UI_ZOOM_STEP).toBe(10);
    expect(stepUiZoom(100, 1)).toBe(110);
    expect(stepUiZoom(100, -1)).toBe(90);
    expect(stepUiZoom(300, 1)).toBe(300);
    expect(stepUiZoom(50, -1)).toBe(50);
  });

  it("maps Ctrl/Cmd plus, minus, and zero to zoom actions", () => {
    expect(zoomShortcutAction(makeKeyEvent({ key: "=", ctrlKey: true }))).toBe(
      "in",
    );
    expect(zoomShortcutAction(makeKeyEvent({ key: "+", metaKey: true }))).toBe(
      "in",
    );
    expect(zoomShortcutAction(makeKeyEvent({ key: "-", ctrlKey: true }))).toBe(
      "out",
    );
    expect(zoomShortcutAction(makeKeyEvent({ key: "0", ctrlKey: true }))).toBe(
      "reset",
    );
    expect(zoomShortcutAction(makeKeyEvent({ key: "=" }))).toBeNull();
    expect(zoomShortcutAction(makeKeyEvent({ key: "a", ctrlKey: true }))).toBeNull();
    expect(
      zoomShortcutAction(
        makeKeyEvent({ key: "=", ctrlKey: true, altKey: true }),
      ),
    ).toBeNull();
  });

  it("accumulates small trackpad wheel deltas and throttles repeated steps", () => {
    const wheel = createWheelZoomAccumulator();
    for (let i = 0; i < 7; i++) {
      expect(wheel.push(-5, 0)).toBe(0);
    }
    expect(wheel.push(-5, 0)).toBe(1);
    expect(wheel.push(-100, 20)).toBe(0);
    expect(wheel.push(-100, 100)).toBe(1);
    expect(wheel.push(100, 200)).toBe(-1);
    expect(wheel.push(0, 300)).toBe(0);
  });

  it("applies the saved zoom on startup", () => {
    localStorage.setItem(UI_ZOOM_STORAGE_KEY, "150");
    cleanup = installUiZoom();

    expect(setZoomMock).toHaveBeenCalledTimes(1);
    expect(setZoomMock).toHaveBeenCalledWith(1.5);
  });

  it("owns desktop keyboard and Ctrl+wheel zoom and persists each change", () => {
    cleanup = installUiZoom();
    setZoomMock.mockClear();

    const zoomIn = makeKeyEvent({ key: "=", ctrlKey: true });
    window.dispatchEvent(zoomIn);
    expect(zoomIn.defaultPrevented).toBe(true);
    expect(localStorage.getItem(UI_ZOOM_STORAGE_KEY)).toBe("110");
    expect(setZoomMock).toHaveBeenLastCalledWith(1.1);

    const zoomOut = makeKeyEvent({ key: "-", ctrlKey: true });
    window.dispatchEvent(zoomOut);
    expect(zoomOut.defaultPrevented).toBe(true);
    expect(localStorage.getItem(UI_ZOOM_STORAGE_KEY)).toBe("100");
    expect(setZoomMock).toHaveBeenLastCalledWith(1);

    const wheel = new WheelEvent("wheel", {
      deltaY: -100,
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(wheel);
    expect(wheel.defaultPrevented).toBe(true);
    expect(localStorage.getItem(UI_ZOOM_STORAGE_KEY)).toBe("110");
    expect(setZoomMock).toHaveBeenLastCalledWith(1.1);

    const reset = makeKeyEvent({ key: "0", metaKey: true });
    window.dispatchEvent(reset);
    expect(reset.defaultPrevented).toBe(true);
    expect(localStorage.getItem(UI_ZOOM_STORAGE_KEY)).toBe("100");
    expect(setZoomMock).toHaveBeenLastCalledWith(1);
  });

  it("notifies subscribers of user zoom changes but not startup restore", () => {
    localStorage.setItem(UI_ZOOM_STORAGE_KEY, "150");
    const events = [];
    const unsubscribe = subscribeUiZoom((detail) => events.push(detail));
    cleanup = installUiZoom();

    expect(events).toEqual([]);

    window.dispatchEvent(makeKeyEvent({ key: "=", ctrlKey: true }));
    expect(events.at(-1)).toEqual({
      percent: 160,
      atMin: false,
      atMax: false,
      mode: UI_ZOOM_MODE_MANUAL,
    });

    window.dispatchEvent(makeKeyEvent({ key: "0", ctrlKey: true }));
    expect(events.at(-1)).toEqual({
      percent: UI_ZOOM_DEFAULT,
      atMin: false,
      atMax: false,
      mode: UI_ZOOM_MODE_MANUAL,
    });

    unsubscribe();
    window.dispatchEvent(makeKeyEvent({ key: "=", ctrlKey: true }));
    expect(events).toHaveLength(2);
  });

  it("notifies subscribers when a shortcut hits the min or max cap", () => {
    localStorage.setItem(UI_ZOOM_STORAGE_KEY, "290");
    const events = [];
    const unsubscribe = subscribeUiZoom((detail) => events.push(detail));
    cleanup = installUiZoom();
    setZoomMock.mockClear();

    window.dispatchEvent(makeKeyEvent({ key: "=", ctrlKey: true }));
    expect(events.at(-1)).toEqual({
      percent: UI_ZOOM_MAX,
      atMin: false,
      atMax: true,
      mode: UI_ZOOM_MODE_MANUAL,
    });

    window.dispatchEvent(makeKeyEvent({ key: "=", ctrlKey: true }));
    expect(events.at(-1)).toEqual({
      percent: UI_ZOOM_MAX,
      atMin: false,
      atMax: true,
      mode: UI_ZOOM_MODE_MANUAL,
    });
    expect(setZoomMock).toHaveBeenCalledTimes(1);

    unsubscribe();
    cleanup();
    setZoomMock.mockClear();

    localStorage.setItem(UI_ZOOM_STORAGE_KEY, "60");
    const minEvents = [];
    const unsubscribeMin = subscribeUiZoom((detail) =>
      minEvents.push(detail),
    );
    cleanup = installUiZoom();
    setZoomMock.mockClear();

    window.dispatchEvent(makeKeyEvent({ key: "-", ctrlKey: true }));
    window.dispatchEvent(makeKeyEvent({ key: "-", ctrlKey: true }));
    expect(minEvents.at(-1)).toEqual({
      percent: UI_ZOOM_MIN,
      atMin: true,
      atMax: false,
      mode: UI_ZOOM_MODE_MANUAL,
    });
    expect(setZoomMock).toHaveBeenCalledTimes(1);
    unsubscribeMin();
  });

  it("resets the active zoom to 100% and keeps shortcuts in sync", () => {
    localStorage.setItem(UI_ZOOM_STORAGE_KEY, "220");
    const events = [];
    const unsubscribe = subscribeUiZoom((detail) => events.push(detail));
    cleanup = installUiZoom();
    setZoomMock.mockClear();

    expect(resetUiZoom()).toBe(true);
    expect(localStorage.getItem(UI_ZOOM_STORAGE_KEY)).toBe("100");
    expect(setZoomMock).toHaveBeenLastCalledWith(1);
    expect(events.at(-1)).toEqual({
      percent: UI_ZOOM_DEFAULT,
      atMin: false,
      atMax: false,
      mode: UI_ZOOM_MODE_MANUAL,
    });

    window.dispatchEvent(makeKeyEvent({ key: "=", ctrlKey: true }));
    expect(localStorage.getItem(UI_ZOOM_STORAGE_KEY)).toBe("110");
    expect(setZoomMock).toHaveBeenLastCalledWith(1.1);
    unsubscribe();
  });

  it("ignores resetUiZoom outside an installed Tauri controller", () => {
    expect(resetUiZoom()).toBe(false);

    delete window.__TAURI_INTERNALS__;
    cleanup = installUiZoom();
    expect(resetUiZoom()).toBe(false);
    expect(setZoomMock).not.toHaveBeenCalled();
  });

  it("does not intercept mouse wheel without Ctrl/Cmd", () => {
    cleanup = installUiZoom();
    setZoomMock.mockClear();

    const wheel = new WheelEvent("wheel", {
      deltaY: -100,
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(wheel);

    expect(wheel.defaultPrevented).toBe(false);
    expect(setZoomMock).not.toHaveBeenCalled();
    expect(localStorage.getItem(UI_ZOOM_STORAGE_KEY)).toBeNull();
  });

  it("leaves browser zoom untouched outside the Tauri runtime", () => {
    delete window.__TAURI_INTERNALS__;
    localStorage.setItem(UI_ZOOM_STORAGE_KEY, "150");
    cleanup = installUiZoom();

    const zoomIn = makeKeyEvent({ key: "=", ctrlKey: true });
    window.dispatchEvent(zoomIn);

    expect(zoomIn.defaultPrevented).toBe(false);
    expect(setZoomMock).not.toHaveBeenCalled();
    expect(localStorage.getItem(UI_ZOOM_STORAGE_KEY)).toBe("150");
  });

  it("exposes the interface size presets in ascending order", () => {
    expect(UI_INTERFACE_SIZE_PRESETS).toEqual([100, 110, 125, 150]);
  });

  it("sets zoom from Settings, persists it, and notifies subscribers", () => {
    const events = [];
    const unsubscribe = subscribeUiZoom((detail) => events.push(detail));
    cleanup = installUiZoom();
    setZoomMock.mockClear();

    expect(setUiZoom(125)).toBe(125);
    expect(localStorage.getItem(UI_ZOOM_STORAGE_KEY)).toBe("125");
    expect(setZoomMock).toHaveBeenCalledTimes(1);
    expect(setZoomMock).toHaveBeenCalledWith(1.25);
    expect(events.at(-1)).toEqual({
      percent: 125,
      atMin: false,
      atMax: false,
      mode: UI_ZOOM_MODE_MANUAL,
    });

    expect(setUiZoom("150")).toBe(150);
    expect(setZoomMock).toHaveBeenLastCalledWith(1.5);
    expect(localStorage.getItem(UI_ZOOM_STORAGE_KEY)).toBe("150");

    window.dispatchEvent(makeKeyEvent({ key: "=", ctrlKey: true }));
    expect(localStorage.getItem(UI_ZOOM_STORAGE_KEY)).toBe("160");
    expect(events.at(-1)).toEqual({
      percent: 160,
      atMin: false,
      atMax: false,
      mode: UI_ZOOM_MODE_MANUAL,
    });
    unsubscribe();
  });

  it("saves an explicit preset outside Tauri without calling native zoom", () => {
    delete window.__TAURI_INTERNALS__;
    const events = [];
    const unsubscribe = subscribeUiZoom((detail) => events.push(detail));

    expect(setUiZoom(110)).toBe(110);
    expect(localStorage.getItem(UI_ZOOM_STORAGE_KEY)).toBe("110");
    expect(localStorage.getItem(UI_ZOOM_MODE_STORAGE_KEY)).toBe(
      UI_ZOOM_MODE_MANUAL,
    );
    expect(setZoomMock).not.toHaveBeenCalled();
    expect(events.at(-1)).toEqual({
      percent: 110,
      atMin: false,
      atMax: false,
      mode: UI_ZOOM_MODE_MANUAL,
    });
    unsubscribe();
  });

  it("starts new profiles in Auto mode and persists explicit mode changes", () => {
    expect(UI_ZOOM_DEFAULT_MODE).toBe(UI_ZOOM_MODE_AUTO);
    expect(loadUiZoomMode()).toBe(UI_ZOOM_MODE_AUTO);
    expect(getUiZoomState()).toEqual({
      percent: UI_ZOOM_DEFAULT,
      mode: UI_ZOOM_MODE_AUTO,
    });

    expect(saveUiZoomMode(UI_ZOOM_MODE_MANUAL)).toBe(UI_ZOOM_MODE_MANUAL);
    expect(localStorage.getItem(UI_ZOOM_MODE_STORAGE_KEY)).toBe(
      UI_ZOOM_MODE_MANUAL,
    );
    expect(loadUiZoomMode()).toBe(UI_ZOOM_MODE_MANUAL);

    expect(saveUiZoomMode(UI_ZOOM_MODE_AUTO)).toBe(UI_ZOOM_MODE_AUTO);
    expect(localStorage.getItem(UI_ZOOM_MODE_STORAGE_KEY)).toBe(
      UI_ZOOM_MODE_AUTO,
    );
    expect(loadUiZoomMode()).toBe(UI_ZOOM_MODE_AUTO);

    expect(saveUiZoomMode("invalid")).toBe(UI_ZOOM_DEFAULT_MODE);
    expect(localStorage.getItem(UI_ZOOM_MODE_STORAGE_KEY)).toBe(
      UI_ZOOM_DEFAULT_MODE,
    );
    expect(loadUiZoomMode()).toBe(UI_ZOOM_DEFAULT_MODE);
  });

  it("starts existing profiles with a saved zoom in Manual mode", () => {
    localStorage.setItem(UI_ZOOM_STORAGE_KEY, "150");
    expect(loadUiZoomMode()).toBe(UI_ZOOM_MODE_MANUAL);
    expect(getUiZoomState()).toEqual({
      percent: 150,
      mode: UI_ZOOM_MODE_MANUAL,
    });
  });

  it("fits a new Tauri profile on startup without saving a zoom value", async () => {
    setMockWindow(1920, { scaleFactor: 2 });
    cleanup = installUiZoom();

    await vi.waitFor(() => expect(setZoomMock).toHaveBeenLastCalledWith(1.5));
    expect(getUiZoomState()).toEqual({
      percent: 150,
      mode: UI_ZOOM_MODE_AUTO,
    });
    expect(localStorage.getItem(UI_ZOOM_STORAGE_KEY)).toBeNull();
  });

  it("restores a saved zoom in Manual mode for existing profiles on startup", async () => {
    localStorage.setItem(UI_ZOOM_STORAGE_KEY, "150");
    setMockWindow(1024);
    cleanup = installUiZoom();
    await settleAsync();

    expect(setZoomMock).toHaveBeenCalledTimes(1);
    expect(setZoomMock).toHaveBeenCalledWith(1.5);
    expect(getUiZoomState()).toEqual({
      percent: 150,
      mode: UI_ZOOM_MODE_MANUAL,
    });
    expect(localStorage.getItem(UI_ZOOM_STORAGE_KEY)).toBe("150");
  });

  it("scales wide windows up to fit a 1280px workspace in 10% steps from 100-200%", () => {
    expect(UI_AUTO_ZOOM_TARGET_WIDTH).toBe(1280);
    expect(UI_AUTO_ZOOM_MIN).toBe(100);
    expect(UI_AUTO_ZOOM_MAX).toBe(200);
    expect(computeAutoZoom(3000)).toBe(200);
    expect(computeAutoZoom(2560)).toBe(200);
    expect(computeAutoZoom(1920)).toBe(150);
    expect(computeAutoZoom(1600)).toBe(130);
    expect(computeAutoZoom(1280)).toBe(100);
    expect(computeAutoZoom(1200)).toBe(100);
    expect(computeAutoZoom(1067)).toBe(100);
    expect(computeAutoZoom(1024)).toBe(100);
    expect(computeAutoZoom(800)).toBe(100);
    expect(computeAutoZoom(400)).toBe(100);
    expect(computeAutoZoom(0)).toBe(UI_ZOOM_DEFAULT);
    expect(computeAutoZoom(Number.NaN)).toBe(UI_ZOOM_DEFAULT);
  });

  it("fits to window using physical width and scale factor without saving zoom", async () => {
    setMockWindow(1920, { scaleFactor: 2 });
    const events = [];
    const unsubscribe = subscribeUiZoom((detail) => events.push(detail));
    cleanup = installUiZoom();
    setZoomMock.mockClear();
    events.length = 0;

    await setUiZoomMode(UI_ZOOM_MODE_AUTO);

    expect(localStorage.getItem(UI_ZOOM_MODE_STORAGE_KEY)).toBe(
      UI_ZOOM_MODE_AUTO,
    );
    expect(localStorage.getItem(UI_ZOOM_STORAGE_KEY)).toBeNull();
    expect(setZoomMock).toHaveBeenCalledTimes(1);
    expect(setZoomMock).toHaveBeenCalledWith(1.5);
    expect(events.at(-1)).toEqual({
      percent: 150,
      atMin: false,
      atMax: false,
      mode: UI_ZOOM_MODE_AUTO,
    });
    expect(getUiZoomState()).toEqual({
      percent: 150,
      mode: UI_ZOOM_MODE_AUTO,
    });
    unsubscribe();
  });

  it("switches Auto to Manual at the current fitted size", async () => {
    setMockWindow(1920);
    const events = [];
    const unsubscribe = subscribeUiZoom((detail) => events.push(detail));
    cleanup = installUiZoom();

    await setUiZoomMode(UI_ZOOM_MODE_AUTO);
    setZoomMock.mockClear();
    await setUiZoomMode(UI_ZOOM_MODE_MANUAL);

    expect(localStorage.getItem(UI_ZOOM_MODE_STORAGE_KEY)).toBe(
      UI_ZOOM_MODE_MANUAL,
    );
    expect(localStorage.getItem(UI_ZOOM_STORAGE_KEY)).toBe("150");
    expect(setZoomMock).toHaveBeenCalledWith(1.5);
    expect(events.at(-1)).toEqual({
      percent: 150,
      atMin: false,
      atMax: false,
      mode: UI_ZOOM_MODE_MANUAL,
    });
    unsubscribe();
  });

  it("lets a manual shortcut override Auto and ignores later window transitions", async () => {
    setMockWindow(1920);
    const resize = captureResizeHandler();
    cleanup = installUiZoom();
    await vi.waitFor(() => expect(resize.current).toBeTypeOf("function"));

    await setUiZoomMode(UI_ZOOM_MODE_AUTO);
    setZoomMock.mockClear();

    window.dispatchEvent(makeKeyEvent({ key: "-", ctrlKey: true }));
    expect(localStorage.getItem(UI_ZOOM_STORAGE_KEY)).toBe("140");
    expect(localStorage.getItem(UI_ZOOM_MODE_STORAGE_KEY)).toBe(
      UI_ZOOM_MODE_MANUAL,
    );
    expect(setZoomMock).toHaveBeenCalledTimes(1);
    expect(setZoomMock).toHaveBeenLastCalledWith(1.4);
    setZoomMock.mockClear();

    windowMock.innerSize.mockResolvedValue({ width: 3200, height: 1800 });
    windowMock.isMaximized.mockResolvedValue(true);
    resize.current({ payload: { width: 3200, height: 1800 } });
    await settleAsync();

    expect(setZoomMock).not.toHaveBeenCalled();
    expect(getUiZoomState()).toEqual({
      percent: 140,
      mode: UI_ZOOM_MODE_MANUAL,
    });

    cleanup();
    cleanup = installUiZoom();
    expect(setZoomMock).toHaveBeenCalledTimes(1);
    expect(setZoomMock).toHaveBeenCalledWith(1.4);
  });

  it("recomputes Auto only on maximize and fullscreen state transitions", async () => {
    localStorage.setItem(UI_ZOOM_MODE_STORAGE_KEY, UI_ZOOM_MODE_AUTO);
    setMockWindow(1920);
    const resize = captureResizeHandler();
    const events = [];
    const unsubscribe = subscribeUiZoom((detail) => events.push(detail));
    cleanup = installUiZoom();
    await vi.waitFor(() => expect(resize.current).toBeTypeOf("function"));
    await vi.waitFor(() => expect(setZoomMock).toHaveBeenLastCalledWith(1.5));
    await settleAsync();
    expect(events).toEqual([]);
    setZoomMock.mockClear();

    windowMock.innerSize.mockResolvedValue({ width: 2560, height: 1440 });
    resize.current({ payload: { width: 2560, height: 1440 } });
    await settleAsync();
    expect(setZoomMock).not.toHaveBeenCalled();
    expect(events).toEqual([]);

    windowMock.innerSize.mockResolvedValue({ width: 2560, height: 1440 });
    windowMock.isMaximized.mockResolvedValue(true);
    resize.current({ payload: { width: 2560, height: 1440 } });
    await vi.waitFor(() => expect(setZoomMock).toHaveBeenLastCalledWith(2));
    expect(events.at(-1)).toEqual({
      percent: 200,
      atMin: false,
      atMax: false,
      mode: UI_ZOOM_MODE_AUTO,
    });

    setZoomMock.mockClear();
    windowMock.innerSize.mockResolvedValue({ width: 1600, height: 900 });
    resize.current({ payload: { width: 1600, height: 900 } });
    await settleAsync();
    expect(setZoomMock).not.toHaveBeenCalled();

    windowMock.innerSize.mockResolvedValue({ width: 1600, height: 900 });
    windowMock.isMaximized.mockResolvedValue(false);
    resize.current({ payload: { width: 1600, height: 900 } });
    await vi.waitFor(() => expect(setZoomMock).toHaveBeenLastCalledWith(1.3));

    setZoomMock.mockClear();
    windowMock.innerSize.mockResolvedValue({ width: 3200, height: 1800 });
    windowMock.isFullscreen.mockResolvedValue(true);
    resize.current({ payload: { width: 3200, height: 1800 } });
    await vi.waitFor(() => expect(setZoomMock).toHaveBeenLastCalledWith(2));
    unsubscribe();
  });

  it("applies Auto mode and fit controls outside Tauri without native zoom", async () => {
    delete window.__TAURI_INTERNALS__;
    const events = [];
    const unsubscribe = subscribeUiZoom((detail) => events.push(detail));

    await setUiZoomMode(UI_ZOOM_MODE_AUTO);
    expect(localStorage.getItem(UI_ZOOM_MODE_STORAGE_KEY)).toBe(
      UI_ZOOM_MODE_AUTO,
    );
    expect(localStorage.getItem(UI_ZOOM_STORAGE_KEY)).toBeNull();
    expect(events.at(-1)).toEqual({
      percent: 100,
      atMin: false,
      atMax: false,
      mode: UI_ZOOM_MODE_AUTO,
    });

    await setUiZoomMode(UI_ZOOM_MODE_MANUAL);
    expect(localStorage.getItem(UI_ZOOM_MODE_STORAGE_KEY)).toBe(
      UI_ZOOM_MODE_MANUAL,
    );
    expect(localStorage.getItem(UI_ZOOM_STORAGE_KEY)).toBe("100");
    expect(events.at(-1)).toEqual({
      percent: 100,
      atMin: false,
      atMax: false,
      mode: UI_ZOOM_MODE_MANUAL,
    });
    expect(setZoomMock).not.toHaveBeenCalled();
    unsubscribe();
  });

  it("resets interface zoom preferences to the default Auto mode and clears the saved zoom", async () => {
    localStorage.setItem(UI_ZOOM_STORAGE_KEY, "180");
    setMockWindow(1920);
    cleanup = installUiZoom();
    setZoomMock.mockClear();

    await resetUiZoomToDefaults();

    expect(localStorage.getItem(UI_ZOOM_STORAGE_KEY)).toBeNull();
    expect(localStorage.getItem(UI_ZOOM_MODE_STORAGE_KEY)).toBe(
      UI_ZOOM_DEFAULT_MODE,
    );
    expect(setZoomMock).toHaveBeenLastCalledWith(1.5);
    expect(getUiZoomState()).toEqual({
      percent: 150,
      mode: UI_ZOOM_MODE_AUTO,
    });
  });

  it("resets browser fallback zoom to Auto defaults without storing 100", async () => {
    delete window.__TAURI_INTERNALS__;
    localStorage.setItem(UI_ZOOM_STORAGE_KEY, "150");
    localStorage.setItem(UI_ZOOM_MODE_STORAGE_KEY, UI_ZOOM_MODE_MANUAL);

    await resetUiZoomToDefaults();

    expect(localStorage.getItem(UI_ZOOM_STORAGE_KEY)).toBeNull();
    expect(localStorage.getItem(UI_ZOOM_MODE_STORAGE_KEY)).toBe(
      UI_ZOOM_DEFAULT_MODE,
    );
    expect(getUiZoomState()).toEqual({
      percent: UI_ZOOM_DEFAULT,
      mode: UI_ZOOM_MODE_AUTO,
    });
  });
});
