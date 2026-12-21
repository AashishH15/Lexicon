// Desktop UI zoom persistence. Tauri exposes setZoom but no zoom getter, so
// the frontend owns the shortcuts, saves each change, and restores it at startup.
// The browser build keeps native browser zoom and never installs these listeners.

import { getCurrentWebview } from "@tauri-apps/api/webview";
import {
  safeLocalStorageGet,
  safeLocalStorageSet,
} from "./draftStorage.js";

export const UI_ZOOM_STORAGE_KEY = "lexicon:uiZoom";
export const UI_ZOOM_DEFAULT = 100;
// WebView2 and WebKit accept 25%-500% native page zoom, but Safari's UI and
// WebKit's own MiniBrowser expose 50%-300%. Lexicon uses that narrower range,
// which still exceeds the WCAG 1.4.4 requirement to resize text to 200%.
export const UI_ZOOM_MIN = 50;
export const UI_ZOOM_MAX = 300;
export const UI_ZOOM_STEP = 10;
export const UI_INTERFACE_SIZE_PRESETS = [100, 110, 125, 150];

const WHEEL_STEP_THRESHOLD = 40;
const WHEEL_STEP_COOLDOWN_MS = 80;

const zoomSubscribers = new Set();
let activeZoomController = null;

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
  emitUiZoomChange(normalized);
  return normalized;
}

export function subscribeUiZoom(listener) {
  if (typeof listener !== "function") return () => {};
  zoomSubscribers.add(listener);
  return () => {
    zoomSubscribers.delete(listener);
  };
}

function emitUiZoomChange(percent) {
  const detail = {
    percent,
    atMin: percent === UI_ZOOM_MIN,
    atMax: percent === UI_ZOOM_MAX,
  };
  for (const listener of zoomSubscribers) {
    try {
      listener(detail);
    } catch (error) {
      console.warn("Lexicon could not update the UI zoom feedback:", error);
    }
  }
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
    if (result && typeof result.catch === "function") {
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
  const wheel = createWheelZoomAccumulator();

  const commit = (next) => {
    const normalized = normalizeUiZoom(next);
    if (normalized !== current) {
      current = normalized;
      saveUiZoom(current);
      applyNativeZoom(current);
    }
    // Notify even when the percentage is unchanged so repeated presses at a
    // cap re-show the feedback pill instead of looking ignored.
    emitUiZoomChange(current);
    return current;
  };
  const reset = () => commit(UI_ZOOM_DEFAULT);
  const controller = {
    reset,
    set: (next) => commit(next),
  };
  activeZoomController = controller;

  const handleKeyDown = (event) => {
    const action = zoomShortcutAction(event);
    if (!action) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (action === "reset") {
      commit(UI_ZOOM_DEFAULT);
    } else {
      commit(stepUiZoom(current, action === "in" ? 1 : -1));
    }
  };

  const handleWheel = (event) => {
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    const direction = wheel.push(wheelDeltaPixels(event), performance.now());
    if (direction !== 0) {
      commit(stepUiZoom(current, direction));
    }
  };

  applyNativeZoom(current);
  window.addEventListener("keydown", handleKeyDown, true);
  window.addEventListener("wheel", handleWheel, {
    passive: false,
    capture: true,
  });

  return () => {
    window.removeEventListener("keydown", handleKeyDown, true);
    window.removeEventListener("wheel", handleWheel, { capture: true });
    if (activeZoomController === controller) activeZoomController = null;
  };
}
