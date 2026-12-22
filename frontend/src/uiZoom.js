// Desktop UI zoom persistence. Tauri exposes setZoom but no zoom getter, so
// the frontend owns the shortcuts, saves each manual change, and restores it
// at startup. Auto mode fits a 1920×1000 workspace on launch and on window
// state changes. The browser build keeps native browser zoom and never
// installs these listeners.

import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  safeLocalStorageGet,
  safeLocalStorageRemove,
  safeLocalStorageSet,
} from "./draftStorage.js";

export const UI_ZOOM_STORAGE_KEY = "lexicon:uiZoom";
export const UI_ZOOM_MODE_STORAGE_KEY = "lexicon:uiZoomMode";
export const UI_ZOOM_DEFAULT = 100;
// WebView2 and WebKit accept 25%-500% native page zoom, but Safari's UI and
// WebKit's own MiniBrowser expose 50%-300%. Lexicon uses that narrower range,
// which still exceeds the WCAG 1.4.4 requirement to resize text to 200%.
export const UI_ZOOM_MIN = 50;
export const UI_ZOOM_MAX = 300;
export const UI_ZOOM_STEP = 10;
export const UI_INTERFACE_SIZE_STOPS = [50, 100, 150, 200, 250, 300];
export const UI_ZOOM_MODE_AUTO = "auto";
export const UI_ZOOM_MODE_MANUAL = "manual";
export const UI_ZOOM_DEFAULT_MODE = UI_ZOOM_MODE_AUTO;
export const UI_AUTO_ZOOM_TARGET_WIDTH = 1920;
export const UI_AUTO_ZOOM_TARGET_HEIGHT = 1000;
export const UI_AUTO_ZOOM_MIN = 100;
export const UI_AUTO_ZOOM_MAX = 200;
export const UI_AUTO_ZOOM_STEP = 10;

const WHEEL_STEP_THRESHOLD = 40;
const WHEEL_STEP_COOLDOWN_MS = 80;

const zoomSubscribers = new Set();
let activeZoomController = null;

function normalizeUiZoomMode(value) {
  if (value === UI_ZOOM_MODE_AUTO || value === UI_ZOOM_MODE_MANUAL) {
    return value;
  }
  return null;
}

export function resetUiZoom() {
  if (!activeZoomController) return false;
  activeZoomController.reset();
  return true;
}

// Settings can set zoom before or without the Tauri controller.
// The browser build saves the preference but cannot change native zoom.
export function setUiZoom(percent) {
  if (activeZoomController) return activeZoomController.set(percent);
  const normalized = saveUiZoom(percent);
  saveUiZoomMode(UI_ZOOM_MODE_MANUAL);
  emitUiZoomChange(normalized, UI_ZOOM_MODE_MANUAL);
  return normalized;
}

export async function setUiZoomMode(mode) {
  const normalized = normalizeUiZoomMode(mode) || UI_ZOOM_DEFAULT_MODE;
  if (activeZoomController) return activeZoomController.setMode(normalized);
  saveUiZoomMode(normalized);
  if (normalized === UI_ZOOM_MODE_MANUAL) {
    const saved = saveUiZoom(loadUiZoom());
    emitUiZoomChange(saved, normalized);
    return { percent: saved, mode: normalized };
  }
  const detail = emitUiZoomChange(loadUiZoom(), normalized);
  return { percent: detail.percent, mode: detail.mode };
}

export async function resetUiZoomToDefaults() {
  if (activeZoomController) return activeZoomController.resetToDefaults();
  if (UI_ZOOM_DEFAULT_MODE === UI_ZOOM_MODE_AUTO) {
    safeLocalStorageRemove(UI_ZOOM_STORAGE_KEY);
  } else {
    saveUiZoom(UI_ZOOM_DEFAULT);
  }
  saveUiZoomMode(UI_ZOOM_DEFAULT_MODE);
  const detail = emitUiZoomChange(loadUiZoom(), UI_ZOOM_DEFAULT_MODE);
  return { percent: detail.percent, mode: detail.mode };
}

export function getUiZoomState() {
  if (activeZoomController) return activeZoomController.getState();
  return { percent: loadUiZoom(), mode: loadUiZoomMode() };
}

export function subscribeUiZoom(listener) {
  if (typeof listener !== "function") return () => {};
  zoomSubscribers.add(listener);
  return () => {
    zoomSubscribers.delete(listener);
  };
}

function emitUiZoomChange(percent, mode) {
  const detail = {
    percent,
    atMin: percent === UI_ZOOM_MIN,
    atMax: percent === UI_ZOOM_MAX,
    mode,
  };
  for (const listener of zoomSubscribers) {
    try {
      listener(detail);
    } catch (error) {
      console.warn("Lexicon could not update the UI zoom feedback:", error);
    }
  }
  return detail;
}

function isTauriRuntime() {
  return typeof window !== "undefined" && Boolean(window.__TAURI_INTERNALS__);
}

export function normalizeUiZoom(value) {
  if (typeof value === "string") {
    if (value.trim() === "") return UI_ZOOM_DEFAULT;
  } else if (typeof value !== "number") {
    return UI_ZOOM_DEFAULT;
  }
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return UI_ZOOM_DEFAULT;
  return Math.min(UI_ZOOM_MAX, Math.max(UI_ZOOM_MIN, Math.round(numeric)));
}

export function loadUiZoom() {
  return normalizeUiZoom(safeLocalStorageGet(UI_ZOOM_STORAGE_KEY));
}

export function saveUiZoom(percent) {
  const normalized = normalizeUiZoom(percent);
  safeLocalStorageSet(UI_ZOOM_STORAGE_KEY, String(normalized));
  return normalized;
}

export function loadUiZoomMode() {
  const stored = normalizeUiZoomMode(
    safeLocalStorageGet(UI_ZOOM_MODE_STORAGE_KEY),
  );
  if (stored) return stored;
  // A saved zoom without a mode predates Auto. Keep it as Manual so an
  // upgrade never replaces the user's chosen zoom.
  if (safeLocalStorageGet(UI_ZOOM_STORAGE_KEY) !== null) {
    return UI_ZOOM_MODE_MANUAL;
  }
  return UI_ZOOM_DEFAULT_MODE;
}

export function saveUiZoomMode(mode) {
  const normalized = normalizeUiZoomMode(mode) || UI_ZOOM_DEFAULT_MODE;
  safeLocalStorageSet(UI_ZOOM_MODE_STORAGE_KEY, normalized);
  return normalized;
}

export function computeAutoZoom(logicalWidth, logicalHeight) {
  const width = Number(logicalWidth);
  const height = Number(logicalHeight);
  if (
    !Number.isFinite(width) ||
    width <= 0 ||
    !Number.isFinite(height) ||
    height <= 0
  ) {
    return UI_ZOOM_DEFAULT;
  }
  // Native zoom shrinks the effective CSS viewport. Use the smaller axis ratio
  // so a short or narrow window never zooms past the 1920×1000 workspace.
  const raw =
    Math.min(
      width / UI_AUTO_ZOOM_TARGET_WIDTH,
      height / UI_AUTO_ZOOM_TARGET_HEIGHT,
    ) * 100;
  const rounded =
    Math.round(raw / UI_AUTO_ZOOM_STEP) * UI_AUTO_ZOOM_STEP;
  return Math.min(UI_AUTO_ZOOM_MAX, Math.max(UI_AUTO_ZOOM_MIN, rounded));
}

export function stepUiZoom(percent, direction) {
  const normalized = normalizeUiZoom(percent);
  const delta = direction < 0 ? -UI_ZOOM_STEP : UI_ZOOM_STEP;
  return normalizeUiZoom(normalized + delta);
}

export function zoomShortcutAction(event) {
  if (!event || event.altKey) return null;
  if (!event.ctrlKey && !event.metaKey) return null;
  switch (event.key) {
    case "+":
    case "=":
      return "in";
    case "-":
    case "_":
      return "out";
    case "0":
      return "reset";
    default:
      return null;
  }
}

export function createWheelZoomAccumulator({
  threshold = WHEEL_STEP_THRESHOLD,
  cooldownMs = WHEEL_STEP_COOLDOWN_MS,
} = {}) {
  let accumulated = 0;
  let lastStepAt = -Infinity;

  return {
    push(deltaY, now) {
      if (!Number.isFinite(deltaY) || deltaY === 0) return 0;
      if (accumulated !== 0 && Math.sign(accumulated) !== Math.sign(deltaY)) {
        accumulated = 0;
      }
      accumulated += deltaY;
      if (Math.abs(accumulated) < threshold) return 0;
      if (now - lastStepAt < cooldownMs) return 0;
      const direction = accumulated < 0 ? 1 : -1;
      accumulated = 0;
      lastStepAt = now;
      return direction;
    },
    reset() {
      accumulated = 0;
      lastStepAt = -Infinity;
    },
  };
}

function wheelDeltaPixels(event) {
  const deltaY = Number(event.deltaY);
  if (!Number.isFinite(deltaY)) return 0;
  if (event.deltaMode === 1) return deltaY * 16;
  if (event.deltaMode === 2) return deltaY * 100;
  return deltaY;
}

function applyNativeZoom(percent) {
  try {
    const result = getCurrentWebview().setZoom(percent / 100);
    if (result && typeof result.then === "function") {
      result.catch((error) => {
        console.warn("Lexicon could not apply the saved UI zoom:", error);
      });
    }
  } catch (error) {
    console.warn("Lexicon could not apply the saved UI zoom:", error);
  }
}

export function installUiZoom() {
  if (!isTauriRuntime()) return () => {};

  let current = loadUiZoom();
  let mode = loadUiZoomMode();
  let closed = false;
  let autoRequestId = 0;
  let revision = 0;
  let windowStateSequence = 0;
  let windowState = null;
  let unlistenResize = null;
  let appWindow = null;
  try {
    appWindow = getCurrentWindow();
  } catch (error) {
    console.warn("Lexicon could not access the desktop window:", error);
  }

  const readLogicalSize = async () => {
    if (!appWindow) throw new Error("The window API is not available.");
    const [size, scaleFactor] = await Promise.all([
      appWindow.innerSize(),
      appWindow.scaleFactor(),
    ]);
    const factor = Number(scaleFactor);
    if (!Number.isFinite(factor) || factor <= 0) {
      throw new Error("The window scale factor is invalid.");
    }
    const logical =
      size && typeof size.toLogical === "function"
        ? size.toLogical(factor)
        : size
          ? {
              width: Number(size.width) / factor,
              height: Number(size.height) / factor,
            }
          : null;
    const width = Number(logical?.width);
    const height = Number(logical?.height);
    if (!Number.isFinite(width) || width <= 0) {
      throw new Error("The window width is invalid.");
    }
    if (!Number.isFinite(height) || height <= 0) {
      throw new Error("The window height is invalid.");
    }
    return { width, height };
  };

  const applyAuto = async ({ announce = false, forceApply = false } = {}) => {
    const requestId = ++autoRequestId;
    const expectedRevision = revision;
    let logicalSize;
    try {
      logicalSize = await readLogicalSize();
    } catch (error) {
      if (!closed) {
        console.warn("Lexicon could not fit the interface to the window:", error);
      }
      return current;
    }
    if (
      closed ||
      requestId !== autoRequestId ||
      expectedRevision !== revision ||
      mode !== UI_ZOOM_MODE_AUTO
    ) {
      return current;
    }
    const next = computeAutoZoom(logicalSize.width, logicalSize.height);
    const changed = next !== current;
    current = next;
    if (forceApply || changed) applyNativeZoom(current);
    if (announce && (changed || forceApply)) {
      emitUiZoomChange(current, mode);
    }
    return current;
  };

  const commitManual = (next) => {
    const normalized = normalizeUiZoom(next);
    const previous = current;
    const wasManual = mode === UI_ZOOM_MODE_MANUAL;
    revision += 1;
    autoRequestId += 1;
    mode = UI_ZOOM_MODE_MANUAL;
    current = normalized;
    saveUiZoom(current);
    saveUiZoomMode(mode);
    if (!wasManual || current !== previous) applyNativeZoom(current);
    emitUiZoomChange(current, mode);
    return current;
  };

  const reset = () => commitManual(UI_ZOOM_DEFAULT);
  const setMode = async (nextMode) => {
    const normalized = normalizeUiZoomMode(nextMode) || UI_ZOOM_DEFAULT_MODE;
    if (normalized === UI_ZOOM_MODE_AUTO) {
      revision += 1;
      mode = UI_ZOOM_MODE_AUTO;
      saveUiZoomMode(mode);
      await applyAuto({ announce: true, forceApply: true });
      return getState();
    }
    const previousMode = mode;
    revision += 1;
    autoRequestId += 1;
    mode = UI_ZOOM_MODE_MANUAL;
    saveUiZoom(current);
    saveUiZoomMode(mode);
    if (previousMode !== UI_ZOOM_MODE_MANUAL) applyNativeZoom(current);
    emitUiZoomChange(current, mode);
    return getState();
  };
  const resetToDefaults = async () => {
    if (UI_ZOOM_DEFAULT_MODE === UI_ZOOM_MODE_MANUAL) return reset();
    safeLocalStorageRemove(UI_ZOOM_STORAGE_KEY);
    return setMode(UI_ZOOM_DEFAULT_MODE);
  };
  const getState = () => ({ percent: current, mode });
  const controller = {
    reset,
    set: (next) => commitManual(next),
    setMode,
    resetToDefaults,
    getState,
  };
  activeZoomController = controller;

  const handleKeyDown = (event) => {
    const action = zoomShortcutAction(event);
    if (!action) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (action === "reset") {
      commitManual(UI_ZOOM_DEFAULT);
    } else {
      commitManual(stepUiZoom(current, action === "in" ? 1 : -1));
    }
  };

  const wheel = createWheelZoomAccumulator();
  const handleWheel = (event) => {
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    const direction = wheel.push(wheelDeltaPixels(event), performance.now());
    if (direction !== 0) {
      commitManual(stepUiZoom(current, direction));
    }
  };

  const detachResizeListener = () => {
    if (typeof unlistenResize !== "function") return;
    const unlisten = unlistenResize;
    unlistenResize = null;
    try {
      const result = unlisten();
      if (result && typeof result.then === "function") {
        result.catch((error) => {
          console.warn("Lexicon could not remove the window resize listener:", error);
        });
      }
    } catch (error) {
      console.warn("Lexicon could not remove the window resize listener:", error);
    }
  };

  if (mode === UI_ZOOM_MODE_AUTO) {
    void applyAuto({ announce: false, forceApply: true });
  } else {
    applyNativeZoom(current);
  }

  if (appWindow) {
    const refreshWindowState = async () => {
      const sequence = ++windowStateSequence;
      try {
        const [maximized, fullscreen] = await Promise.all([
          appWindow.isMaximized(),
          appWindow.isFullscreen(),
        ]);
        if (closed || sequence !== windowStateSequence) return null;
        const nextState = `${maximized ? "1" : "0"}:${fullscreen ? "1" : "0"}`;
        const previousState = windowState;
        windowState = nextState;
        return { previousState, nextState };
      } catch (error) {
        if (!closed) {
          console.warn(
            "Lexicon could not read the window state for Auto zoom:",
            error,
          );
        }
        return null;
      }
    };

    void refreshWindowState();
    const handleResize = () => {
      void (async () => {
        const result = await refreshWindowState();
        if (
          !result ||
          result.previousState === null ||
          result.previousState === result.nextState
        ) {
          return;
        }
        if (closed || mode !== UI_ZOOM_MODE_AUTO) return;
        await applyAuto({ announce: true, forceApply: false });
      })();
    };

    Promise.resolve(appWindow.onResized(handleResize))
      .then((unlisten) => {
        unlistenResize = unlisten;
        if (closed) detachResizeListener();
      })
      .catch((error) => {
        if (!closed) {
          console.warn("Lexicon could not listen for window resizes:", error);
        }
      });
  }

  window.addEventListener("keydown", handleKeyDown, true);
  window.addEventListener("wheel", handleWheel, {
    passive: false,
    capture: true,
  });

  return () => {
    closed = true;
    autoRequestId += 1;
    revision += 1;
    window.removeEventListener("keydown", handleKeyDown, true);
    window.removeEventListener("wheel", handleWheel, { capture: true });
    detachResizeListener();
    if (activeZoomController === controller) activeZoomController = null;
  };
}
