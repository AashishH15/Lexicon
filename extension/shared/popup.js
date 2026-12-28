// Popup: proofread and rewrite a selected field.

import {
  discoverBackend,
  PAIRED_TOKEN_STORAGE_KEY,
} from "./api.js";
import {
  EXPRESS_TOOL,
  TRANSFORM_TOOLS,
} from "./prompts.js";
import {
  EXPRESS_MAX_CHARS,
  EXPRESS_TONES,
} from "./expressParser.js";
import { createBackendStatus } from "./backendStatus.js";
import { normalizeSite } from "./settings.js";

// Keep equal to MAX_TEXT_CHARS in background.js and content.js.
const MAX_TEXT_CHARS = 50_000;

const statusEl = document.getElementById("status");
const engineEl = document.getElementById("engine");
const lexStatusEl = document.getElementById("lex-status");
const statusIconEl = document.getElementById("status-icon");
const inputEl = document.getElementById("input");
const proofreadBtn = document.getElementById("proofread");
const rewriteToolEl = document.getElementById("rewrite-tool");
const rewriteBtn = document.getElementById("rewrite");
const resultsEl = document.getElementById("results");
const pauseProofreadingEl = document.getElementById("pause-proofreading");
const deepAutoRunEl = document.getElementById("deep-auto-run");
const disableSiteEl = document.getElementById("disable-site");
const siteNameEl = document.getElementById("site-name");
const settingsStatusEl = document.getElementById("settings-status");
const aiSetupNoticeEl = document.getElementById("ai-setup-notice");
const aiSetupOpenBtn = document.getElementById("ai-setup-open");
const aiSetupRecheckBtn = document.getElementById("ai-setup-recheck");
const aiSetupFeedbackEl = document.getElementById("ai-setup-feedback");
const proofreadLanguageEl = document.getElementById("proofread-language");
const dictionaryWordEl = document.getElementById("dictionary-word");
const dictionaryAddButtonEl = document.getElementById("dictionary-add-button");
const dictionaryListEl = document.getElementById("dictionary-list");
const dictionaryEmptyEl = document.getElementById("dictionary-empty");
const dictionaryCountEl = document.getElementById("dictionary-count");
const dictionaryStatusEl = document.getElementById("dictionary-status");
const fieldSelectEl = document.getElementById("field-select");
const pairingSectionEl = document.getElementById("pairing-section");
const pairingCodeEl = document.getElementById("pairing-code");
const pairingButtonEl = document.getElementById("pairing-button");
const pairingStatusEl = document.getElementById("pairing-status");
const isFirefoxExtension = (
  browser.runtime?.getURL?.("") || ""
).startsWith("moz-extension://");

// Phosphor TrashSimple, regular weight, matching the desktop app icons.
const SVG_NS = "http://www.w3.org/2000/svg";
const TRASH_SIMPLE_PATH =
  "M216,48H40a8,8,0,0,0,0,16h8V208a16,16,0,0,0,16,16H192a16,16,0,0,0," +
  "16-16V64h8a8,8,0,0,0,0-16ZM192,208H64V64H192ZM80,24a8,8,0,0,1,8-8h80a8,8,0," +
  "0,1,0,16H88A8,8,0,0,1,80,24Z";

function createTrashSimpleIcon() {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 256 256");
  svg.setAttribute("width", "14");
  svg.setAttribute("height", "14");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "16");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute("d", TRASH_SIMPLE_PATH);
  svg.appendChild(path);
  return svg;
}

let fieldText = "";
let selectedText = "";
let selection = null;
let fieldReady = false;
let selectedFieldId = "";
let selectedFrameId = null;
let currentTabId = null;
let currentSite = "";
let monitorState = "checking";
let settingsLoaded = false;
let extensionPaired = false;
let pairingStatusLoaded = !isFirefoxExtension;
let aiSetupBusy = false;
let operationStatus = null;
let aiStatusSettled = false;
let fieldRetryTimer = null;
let settings = {
  paused: false,
  deepAutoRun: false,
  siteDisabled: false,
  aiConfigured: null,
  expressGate: null,
  engine: "",
  proofreadLanguage: "",
  userDictionary: [],
};
const lexStatusApi = globalThis.__lexiconLexStatus;

for (const tool of TRANSFORM_TOOLS) {
  const option = document.createElement("option");
  option.value = tool;
  option.textContent = tool;
  rewriteToolEl.appendChild(option);
}

rewriteToolEl.addEventListener("change", () => {
  rewriteBtn.textContent = rewriteToolEl.value;
});

function setActionsEnabled(enabled) {
  proofreadBtn.disabled = !enabled;
  rewriteBtn.disabled = !enabled;
}

function isPairingRequired() {
  return isFirefoxExtension && pairingStatusLoaded && !extensionPaired;
}

function refreshActions() {
  const connected = monitor.state === "connected" && !isPairingRequired();
  const ready = settingsLoaded && fieldReady && fieldText.trim().length > 0;
  proofreadBtn.disabled =
    !connected || !ready || settings.paused || settings.siteDisabled;
  rewriteBtn.disabled =
    !connected ||
    !ready ||
    settings.siteDisabled ||
    settings.aiConfigured === false;
}

function setFieldOptions(fields, selectedId = "") {
  fieldSelectEl.replaceChildren();
  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = fields.length
    ? "Choose a visible text field…"
    : "No visible text fields found";
  fieldSelectEl.appendChild(placeholder);
  for (const field of fields) {
    const option = document.createElement("option");
    option.value = field.id;
    option.textContent = field.preview
      ? `${field.label} — ${field.preview}`
      : field.label;
    fieldSelectEl.appendChild(option);
  }
  fieldSelectEl.value = fields.some((field) => field.id === selectedId)
    ? selectedId
    : "";
}

function setOperationStatus(status, options = {}) {
  operationStatus = {
    status,
    message: options.message || "",
    issueCount: options.issueCount || 0,
    aiBusy: Boolean(options.aiBusy),
  };
  renderLexStatus();
}

function renderLexStatus() {
  if (!lexStatusApi || !lexStatusEl || !statusIconEl) return;
  const waitingForPairingStatus =
    isFirefoxExtension && !pairingStatusLoaded && monitorState === "connected";
  if (monitorState === "connected" && isPairingRequired()) {
    lexStatusEl.className = "lex-status pairing-required";
    lexStatusEl.dataset.lexStatus = "pairing-required";
    lexStatusEl.setAttribute(
      "aria-label",
      "Pairing required. Enter a pairing code from Lexicon Settings.",
    );
    lexStatusEl.setAttribute("aria-busy", "false");
    statusIconEl.src = lexStatusApi.iconUrl(lexStatusApi.LEX_STATUS.DISABLED);
    statusIconEl.alt = "";
    statusEl.textContent = "Pairing required";
    if (engineEl) {
      engineEl.textContent = "";
      engineEl.hidden = true;
    }
    return;
  }
  // One checking phase until both probes settle. Showing "ready" before
  // the engine and language arrive reads as finished while nothing is
  // usable yet, so stay checking instead.
  const baseStatus = lexStatusApi.resolveLexStatus({
    checking:
      monitorState === "checking" ||
      waitingForPairingStatus ||
      (monitorState === "connected" && !aiStatusSettled),
    offline: monitorState === "offline",
    disabled: settings.paused || settings.siteDisabled,
    matches: null,
  });
  const blocked =
    baseStatus === lexStatusApi.LEX_STATUS.CHECKING ||
    baseStatus === lexStatusApi.LEX_STATUS.DISABLED ||
    baseStatus === lexStatusApi.LEX_STATUS.NO_CONNECTION;
  const status =
    blocked || !operationStatus ? baseStatus : operationStatus.status;
  const issueCount = operationStatus?.issueCount || 0;
  const message =
    blocked || !operationStatus
      ? lexStatusApi.messageFor(status, {
          issueCount,
          aiBusy: false,
          selected: false,
        })
      : operationStatus.message ||
        lexStatusApi.messageFor(status, {
          issueCount,
          aiBusy: operationStatus.aiBusy,
          selected: operationStatus.aiBusy,
        });
  const meta = lexStatusApi.metaFor(status);
  lexStatusEl.className = `lex-status ${status}`;
  lexStatusEl.dataset.lexStatus = status;
  lexStatusEl.setAttribute(
    "aria-label",
    status === lexStatusApi.LEX_STATUS.ISSUES && issueCount > 0
      ? `Lex found ${issueCount} ${
          issueCount === 1 ? "issue" : "issues"
        }.`
      : meta.ariaLabel,
  );
  lexStatusEl.setAttribute("aria-busy", meta.busy ? "true" : "false");
  statusIconEl.src = lexStatusApi.iconUrl(status);
  statusIconEl.alt = "";
  statusEl.textContent = message;
  if (engineEl) {
    engineEl.textContent = settings.engine || "";
    engineEl.hidden = !settings.engine || monitorState !== "connected";
  }
}

function clearFieldTarget(message) {
  selectedFieldId = "";
  selectedFrameId = null;
  fieldReady = false;
  fieldText = "";
  selectedText = "";
  selection = null;
  fieldSelectEl.value = "";
  inputEl.value = "";
  inputEl.placeholder = message;
  refreshActions();
}

async function selectField(fieldId) {
  if (!settingsLoaded || !fieldId || settings.siteDisabled) {
    clearFieldTarget(
      !settingsLoaded
        ? "Loading Lexicon settings…"
        : settings.siteDisabled
          ? "Lexicon is disabled on this site."
          : "Choose a visible text field above to use Tone.",
    );
    return false;
  }
  try {
    const response = await sendToContent({
      type: "lexicon:select-field",
      fieldId,
    }, selectedFrameId);
    if (!response?.ok) {
      clearFieldTarget(
        response?.error === "site-disabled"
          ? "Lexicon is disabled on this site."
          : response?.error === "text-too-long"
            ? "This field is too long to check (over 50,000 characters)."
            : response?.error === "settings-not-ready"
              ? "Loading Lexicon settings…"
              : "Choose a visible text field above to use Tone.",
      );
      return false;
    }
    const text = String(response.text || "");
    if (text.length > MAX_TEXT_CHARS) {
      clearFieldTarget(
        "This field is too long to check (over 50,000 characters).",
      );
      return false;
    }
    selectedFieldId = response.fieldId || fieldId;
    fieldText = text;
    selection =
      response.selection &&
      Number.isInteger(response.selection.start) &&
      Number.isInteger(response.selection.end) &&
      response.selection.end > response.selection.start
        ? {
            start: response.selection.start,
            end: response.selection.end,
            text: String(response.selection.text || ""),
          }
        : null;
    selectedText = selection?.text || fieldText;
    fieldReady = true;
    inputEl.value = selectedText;
    inputEl.placeholder = selection
      ? "Selected text preview."
      : "Selected text field preview.";
    refreshActions();
    return true;
  } catch {
    clearFieldTarget("Lexicon can't run on this page.");
    return false;
  }
}

function setPairingStatus(message, error = false) {
  if (!pairingStatusEl) return;
  pairingStatusEl.textContent = message;
  pairingStatusEl.classList.toggle("error", error);
}

function renderPairing() {
  if (!pairingSectionEl) return;
  pairingSectionEl.hidden = !isFirefoxExtension;
  if (!isFirefoxExtension) return;
  if (extensionPaired && !pairingStatusEl?.textContent) {
    setPairingStatus("Paired with Lexicon.");
  }
}

async function loadPairingStatus() {
  if (!isFirefoxExtension || !pairingSectionEl) return;
  try {
    const response = await browser.runtime.sendMessage({
      type: "lexicon:get-pairing-status",
    });
    if (!response?.ok) return;
    const wasPaired = extensionPaired;
    extensionPaired = Boolean(response.paired);
    pairingStatusLoaded = true;
    if (pairingStatusEl && !pairingStatusEl.classList.contains("error")) {
      setPairingStatus(extensionPaired ? "Paired with Lexicon." : "");
    }
    if (wasPaired && !extensionPaired) {
      settings.aiConfigured = null;
      settings.engine = "";
      settings.proofreadLanguage = "";
      aiStatusSettled = false;
      setPairingStatus(
        "Pairing ended. Enter a new code from Lexicon Settings.",
        true,
      );
    }
    renderPairing();
    renderSettings();
    if (extensionPaired && !wasPaired && monitorState === "connected") {
      syncDictionaryFromPopup();
      loadAiStatus();
    }
  } catch {
    pairingStatusLoaded = true;
    renderSettings();
    // Pairing status is optional if the background page is unavailable.
  }
}

async function pairExtensionFromPopup() {
  if (!isFirefoxExtension || !pairingCodeEl || !pairingButtonEl) return;
  const code = pairingCodeEl.value.trim();
  if (!code) {
    setPairingStatus("Enter the pairing code from Lexicon Settings.", true);
    pairingCodeEl.focus();
    return;
  }
  pairingButtonEl.disabled = true;
  setPairingStatus("Pairing…");
  try {
    const response = await browser.runtime.sendMessage({
      type: "lexicon:pair",
      code,
    });
    if (!response?.ok) {
      throw new Error(response?.error || "pairing-failed");
    }
    pairingCodeEl.value = "";
    extensionPaired = true;
    pairingStatusLoaded = true;
    aiStatusSettled = false;
    setPairingStatus("Paired. Lexicon will remember this browser.");
    renderSettings();
    monitor.start();
  } catch (error) {
    const message =
      error?.message === "backend_unreachable"
        ? "Open Lexicon to pair."
        : error?.message || "Could not pair.";
    setPairingStatus(message, true);
  } finally {
    pairingButtonEl.disabled = false;
  }
}

function renderSettings() {
  // Settings controls are ready as soon as local extension settings load.
  // They do not depend on the desktop backend, so users can pause
  // proofreading or disable on a site even when offline.
  const controlsReady = settingsLoaded;
  pauseProofreadingEl.checked = Boolean(settings.paused);
  pauseProofreadingEl.disabled = !controlsReady;
  deepAutoRunEl.checked = Boolean(settings.deepAutoRun);
  deepAutoRunEl.disabled = !controlsReady;
  disableSiteEl.checked = Boolean(settings.siteDisabled);
  disableSiteEl.disabled = !controlsReady || !currentSite;
  siteNameEl.textContent = currentSite || "this site";
  rewriteToolEl.disabled = !controlsReady || Boolean(settings.siteDisabled);
  fieldSelectEl.disabled = !controlsReady || Boolean(settings.siteDisabled);
  const showAiSetupNotice =
    monitorState === "connected" &&
    !isPairingRequired() &&
    !settings.siteDisabled &&
    !settings.paused &&
    settings.aiConfigured === false;
  if (settings.siteDisabled) {
    settingsStatusEl.textContent = "Lexicon is disabled on this site.";
  } else if (settings.paused) {
    settingsStatusEl.textContent = "Proofreading is paused. Rewrite remains available.";
  } else if (showAiSetupNotice) {
    settingsStatusEl.textContent = "";
  } else if (!currentSite) {
    settingsStatusEl.textContent = "This page cannot be disabled from the extension.";
  } else {
    settingsStatusEl.textContent = "";
  }
  settingsStatusEl.hidden = !settingsStatusEl.textContent;
  if (aiSetupNoticeEl) {
    const wasHidden = aiSetupNoticeEl.hidden;
    aiSetupNoticeEl.hidden = !showAiSetupNotice;
    if (!showAiSetupNotice && !wasHidden) {
      setAiSetupFeedback("");
    }
  }
  // Read-only readout of the variant the extension checks in. The app
  // owns the choice; this line only proves which one arrived.
  if (proofreadLanguageEl) {
    proofreadLanguageEl.textContent = settings.proofreadLanguage
      ? `Proofreading in ${settings.proofreadLanguage} (from the Lexicon app).`
      : "";
    proofreadLanguageEl.hidden = !proofreadLanguageEl.textContent;
  }
  renderLexStatus();
  refreshActions();
}

function setAiSetupFeedback(message, error = false) {
  if (!aiSetupFeedbackEl) return;
  aiSetupFeedbackEl.textContent = message;
  aiSetupFeedbackEl.classList.toggle("error", error);
  aiSetupFeedbackEl.hidden = !message;
}

function setAiSetupBusy(busy) {
  aiSetupBusy = busy;
  if (aiSetupOpenBtn) aiSetupOpenBtn.disabled = busy;
  if (aiSetupRecheckBtn) aiSetupRecheckBtn.disabled = busy;
}

async function openAiSettingsFromPopup() {
  if (aiSetupBusy || !aiSetupOpenBtn) return;
  aiSetupBusy = true;
  aiSetupOpenBtn.disabled = true;
  if (aiSetupRecheckBtn) aiSetupRecheckBtn.disabled = true;
  setAiSetupFeedback("Opening Lexicon…");
  try {
    const response = await browser.runtime.sendMessage({
      type: "lexicon:open-ai-settings",
    });
    if (response?.ok && response.desktopAvailable) {
      setAiSetupFeedback(
        "Opening Settings → Lex's Engine in Lexicon. If it didn't come to the front, open Lexicon from the taskbar or menu bar.",
      );
    } else if (response?.ok || response?.error === "unsupported") {
      setAiSetupFeedback(
        "Open Lexicon, go to Settings → Lex's Engine to set up a model, then click Check again.",
      );
    } else if (response?.error === "rate_limited") {
      setAiSetupFeedback(
        "Already opening Lexicon. Check the app window or taskbar.",
      );
    } else if (response?.error === "backend_unreachable") {
      setAiSetupFeedback(
        "Lexicon isn't running. Launch it, then open Settings → Lex's Engine.",
      );
    } else {
      setAiSetupFeedback(
        "Could not open Lexicon automatically. Open Settings → Lex's Engine in Lexicon.",
        true,
      );
    }
  } catch {
    setAiSetupFeedback(
      "Could not open Lexicon automatically. Open Settings → Lex's Engine in Lexicon.",
      true,
    );
  } finally {
    setAiSetupBusy(false);
  }
}

async function recheckAiStatusFromPopup() {
  if (aiSetupBusy || !aiSetupRecheckBtn) return;
  aiSetupBusy = true;
  aiSetupRecheckBtn.disabled = true;
  if (aiSetupOpenBtn) aiSetupOpenBtn.disabled = true;
  setAiSetupFeedback("Checking…");
  try {
    await loadAiStatus();
    if (monitorState !== "connected") {
      setAiSetupFeedback(
        "Lexicon isn't running. Launch it, then open Settings → Lex's Engine.",
      );
    } else if (settings.aiConfigured === false) {
      setAiSetupFeedback(
        "Still not configured. Finish setup in Lexicon, then check again.",
      );
    } else {
      setAiSetupFeedback("");
    }
  } finally {
    setAiSetupBusy(false);
  }
}

function renderDictionary() {
  const words = Array.isArray(settings.userDictionary)
    ? settings.userDictionary
    : [];
  dictionaryCountEl.textContent = words.length
    ? `${words.length} word${words.length === 1 ? "" : "s"}`
    : "";
  dictionaryListEl.replaceChildren();
  dictionaryEmptyEl.hidden = words.length > 0;
  for (const word of words) {
    const item = document.createElement("li");
    const label = document.createElement("span");
    label.className = "word";
    label.textContent = word;
    item.appendChild(label);
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "dictionary-remove";
    remove.title = "Remove";
    remove.setAttribute("aria-label", `Remove ${word} from dictionary`);
    remove.appendChild(createTrashSimpleIcon());
    remove.addEventListener("click", () => removeDictionaryWordFromPopup(word, remove));
    item.appendChild(remove);
    dictionaryListEl.appendChild(item);
  }
}

function syncDictionaryFromPopup() {
  browser.runtime
    .sendMessage({ type: "lexicon:sync-dictionary" })
    .then((response) => {
      if (!response?.ok) return;
      settings = {
        ...settings,
        ...response,
        userDictionary: Array.isArray(response.userDictionary)
          ? response.userDictionary
          : settings.userDictionary,
      };
      renderDictionary();
    })
    .catch(() => {});
}

function setDictionaryStatus(message, error = false) {
  dictionaryStatusEl.textContent = message;
  dictionaryStatusEl.classList.toggle("error", error);
}

function applyDictionaryResponse(response) {
  if (!response?.ok) {
    throw new Error(response?.error || "dictionary-update-failed");
  }
  settings = {
    ...settings,
    ...response,
    userDictionary: Array.isArray(response.userDictionary)
      ? response.userDictionary
      : settings.userDictionary,
  };
  renderDictionary();
}

async function addDictionaryWordFromPopup() {
  const word = dictionaryWordEl.value.trim();
  if (!word) return;
  dictionaryAddButtonEl.disabled = true;
  try {
    const response = await browser.runtime.sendMessage({
      type: "lexicon:add-to-dictionary",
      word,
    });
    applyDictionaryResponse(response);
    dictionaryWordEl.value = "";
    setDictionaryStatus(
      response.queued
        ? "Saved locally. It will sync when Lexicon is running."
        : response.added === false
          ? `"${word}" is already in your dictionary.`
          : "",
    );
  } catch (error) {
    setDictionaryStatus(error?.message || "Could not update the dictionary.", true);
  } finally {
    dictionaryAddButtonEl.disabled = false;
    dictionaryWordEl.focus();
  }
}

async function removeDictionaryWordFromPopup(word, button) {
  if (button) button.disabled = true;
  try {
    const response = await browser.runtime.sendMessage({
      type: "lexicon:remove-from-dictionary",
      word,
    });
    applyDictionaryResponse(response);
    setDictionaryStatus(
      response.queued
        ? "Removal saved locally. It will sync when Lexicon is running."
        : "",
    );
  } catch (error) {
    if (button) button.disabled = false;
    setDictionaryStatus(error?.message || "Could not update the dictionary.", true);
  }
}

async function getCurrentTab() {
  const [tab] = await browser.tabs.query({
    active: true,
    currentWindow: true,
  });
  currentTabId = Number.isInteger(tab?.id) ? tab.id : null;
  currentSite = normalizeSite(tab?.url || "");
  return tab;
}

async function loadSettings() {
  try {
    await getCurrentTab();
    const response = await browser.runtime.sendMessage({
      type: "lexicon:get-settings",
      site: currentSite,
      tabId: currentTabId,
    });
    if (response?.ok === false) throw new Error(response.error);
    if (!currentSite && response?.site) {
      currentSite = normalizeSite(response.site);
    }
    settings = {
      ...settings,
      ...response,
      siteDisabled: Boolean(response?.siteDisabled),
      aiConfigured:
        typeof response?.aiConfigured === "boolean"
          ? response.aiConfigured
          : settings.aiConfigured,
    };
  } catch {
    settings = {
      paused: true,
      deepAutoRun: false,
      siteDisabled: true,
      aiConfigured: null,
      expressGate: null,
      engine: "",
      proofreadLanguage: "",
      userDictionary: [],
    };
  }
  settingsLoaded = true;
  renderSettings();
  renderDictionary();
  if (settings.siteDisabled) {
    setFieldOptions([]);
    clearFieldTarget("Lexicon is disabled on this site.");
    clearResults();
  } else {
    refreshField();
  }
}

async function updatePause(event) {
  const previous = settings.paused;
  pauseProofreadingEl.disabled = true;
  try {
    const response = await browser.runtime.sendMessage({
      type: "lexicon:set-paused",
      paused: event.target.checked,
      site: currentSite,
    });
    if (response?.ok === false) throw new Error(response.error);
    settings = {
      ...settings,
      ...response,
      paused: Boolean(response.paused),
    };
  } catch {
    settings.paused = previous;
    pauseProofreadingEl.checked = previous;
    settingsStatusEl.textContent = "Could not update the proofreading setting.";
  } finally {
    pauseProofreadingEl.disabled = false;
    renderSettings();
  }
}

async function updateDeepAutoRun(event) {
  const previous = settings.deepAutoRun;
  deepAutoRunEl.disabled = true;
  try {
    const response = await browser.runtime.sendMessage({
      type: "lexicon:set-deep-auto-run",
      enabled: event.target.checked,
      site: currentSite,
    });
    if (response?.ok === false) throw new Error(response.error);
    settings = {
      ...settings,
      ...response,
      deepAutoRun: Boolean(response.deepAutoRun),
    };
  } catch {
    settings.deepAutoRun = previous;
    deepAutoRunEl.checked = previous;
    settingsStatusEl.textContent = "Could not update the Deep Proofread setting.";
  } finally {
    deepAutoRunEl.disabled = false;
    renderSettings();
  }
}

async function updateSiteDisabled(event) {
  if (!currentSite) return;
  const previous = settings.siteDisabled;
  disableSiteEl.disabled = true;
  try {
    const response = await browser.runtime.sendMessage({
      type: "lexicon:set-site-disabled",
      site: currentSite,
      disabled: event.target.checked,
    });
    if (response?.ok === false) throw new Error(response.error);
    settings = {
      ...settings,
      ...response,
      siteDisabled: Boolean(response.siteDisabled),
    };
  } catch {
    settings.siteDisabled = previous;
    disableSiteEl.checked = previous;
    settingsStatusEl.textContent = "Could not update the site setting.";
  } finally {
    disableSiteEl.disabled = !currentSite;
    renderSettings();
    if (settings.siteDisabled) {
      setFieldOptions([]);
      clearFieldTarget("Lexicon is disabled on this site.");
      clearResults();
    } else {
      refreshField();
    }
  }
}

function renderStatus(state) {
  monitorState = state;
  renderLexStatus();
  renderSettings();
  if (state === "connected" && pairingStatusLoaded && !isPairingRequired()) {
    syncDictionaryFromPopup();
    loadAiStatus();
  }
  refreshField();
}

const monitor = createBackendStatus({
  ping: async () => (await discoverBackend()) !== null,
  onChange: renderStatus,
});

async function loadAiStatus() {
  if (monitorState !== "connected" || !pairingStatusLoaded || isPairingRequired()) {
    return;
  }
  try {
    const response = await browser.runtime.sendMessage({
      type: "lexicon:get-ai-status",
    });
    if (monitorState !== "connected" || !response?.ok) return;
    settings.aiConfigured =
      typeof response?.configured === "boolean"
        ? response.configured
        : null;
    if (typeof response?.express === "string") {
      settings.expressGate = response.express;
    }
    settings.engine = typeof response?.engine === "string" ? response.engine : "";
    settings.proofreadLanguage =
      typeof response?.language === "string" ? response.language : "";
  } catch {
    // The connection indicator remains authoritative if the AI probe fails.
  } finally {
    aiStatusSettled = true;
    renderSettings();
  }
}

async function sendToContent(msg, frameId = null) {
  const tab = await getCurrentTab();
  if (!tab?.id) throw new Error("no-tab");
  const request = {
    type: "lexicon:content-command",
    tabId: tab.id,
    message: msg,
  };
  if (Number.isInteger(frameId)) request.frameId = frameId;
  return browser.runtime.sendMessage(request);
}

async function refreshField(retryCount = 0) {
  if (fieldRetryTimer) {
    clearTimeout(fieldRetryTimer);
    fieldRetryTimer = null;
  }
  const previousFieldId = selectedFieldId;
  fieldReady = false;
  fieldText = "";
  selectedText = "";
  selection = null;
  inputEl.value = "";
  if (!settingsLoaded) {
    setFieldOptions([]);
    clearFieldTarget("Loading Lexicon settings…");
    return;
  }
  if (settings.siteDisabled) {
    setFieldOptions([]);
    clearFieldTarget("Lexicon is disabled on this site.");
    return;
  }
  fieldSelectEl.disabled = true;
  inputEl.placeholder = "Choose a visible text field above to use Tone.";
  try {
    const response = await sendToContent({ type: "lexicon:list-fields" });
    if (!response?.ok) {
      if (response?.error === "settings-not-ready" && retryCount < 10) {
        clearFieldTarget("Loading Lexicon settings…");
        fieldRetryTimer = setTimeout(() => {
          fieldRetryTimer = null;
          refreshField(retryCount + 1);
        }, 200);
        return;
      }
      setFieldOptions([]);
      clearFieldTarget(
        response?.error === "site-disabled"
          ? "Lexicon is disabled on this site."
          : response?.error === "settings-not-ready"
            ? "Loading Lexicon settings…"
            : "Lexicon can't find a text field on this page.",
      );
      return;
    }
    const fields = Array.isArray(response.fields) ? response.fields : [];
    fieldSelectEl.disabled = false;
    selectedFrameId = Number.isInteger(response.frameId)
      ? response.frameId
      : null;
    const fieldIds = new Set(fields.map((field) => field.id));
    setFieldOptions(fields);
    const preferredId =
      (fieldIds.has(response.activeId) && response.activeId) ||
      (fieldIds.has(previousFieldId) && previousFieldId) ||
      (fields.length === 1 && fields[0].id) ||
      "";
    if (!preferredId) {
      selectedFieldId = "";
      selectedText = "";
      selection = null;
      inputEl.placeholder = fields.length
        ? "Choose a visible text field above to use Tone."
        : "No visible text fields found on this page.";
      refreshActions();
      return;
    }
    fieldSelectEl.value = preferredId;
    await selectField(preferredId);
  } catch {
    setFieldOptions([]);
    clearFieldTarget("Lexicon can't run on this page.");
  }
  if (!fieldReady) {
    refreshActions();
  }
}

function clearResults() {
  resultsEl.replaceChildren();
}

function showEmpty(message) {
  const el = document.createElement("p");
  el.className = "empty";
  el.textContent = message;
  resultsEl.appendChild(el);
}

function showRewrite(
  text,
  targetFieldId,
  targetFrameId,
  sourceText,
  selectedRange,
  tool = "Rewrite",
) {
  const box = document.createElement("div");
  box.className = "rewrite";
  box.textContent = text;
  resultsEl.appendChild(box);
  attachReplaceButton(
    () => text,
    targetFieldId,
    targetFrameId,
    sourceText,
    selectedRange,
    tool,
  );
}

function attachReplaceButton(
  getText,
  targetFieldId,
  targetFrameId,
  sourceText,
  selectedRange,
  tool = "Rewrite",
) {
  const replaceBtn = document.createElement("button");
  replaceBtn.type = "button";
  replaceBtn.textContent = "Replace selection";
  replaceBtn.addEventListener("click", async () => {
    replaceBtn.disabled = true;
    try {
      const response = await sendToContent({
        type: "lexicon:replace-selection",
        text: getText(),
        sourceText,
        selectedText: selectedRange?.text || sourceText,
        selection: selectedRange,
        fieldId: targetFieldId,
        tool,
      }, targetFrameId);
      if (!response?.ok) {
        if (response?.error === "site-disabled") {
          showError(response.error);
        } else {
          showEmpty("The field changed. Proofread it again, then rewrite.");
        }
        return;
      }
      clearResults();
      showEmpty("Replaced in the field.");
      refreshField();
    } catch (error) {
      showError(error);
    } finally {
      replaceBtn.disabled = false;
    }
  });
  resultsEl.appendChild(replaceBtn);
}

function toneLabel(tone) {
  return tone.charAt(0).toUpperCase() + tone.slice(1);
}

function showExpressTones(
  parsed,
  targetFieldId,
  targetFrameId,
  sourceText,
  selectedRange,
) {
  const tones =
    parsed && typeof parsed.tones === "object" ? parsed.tones : {};
  const hasText = EXPRESS_TONES.some((tone) =>
    String(tones[tone] || "").trim(),
  );
  if (!hasText) {
    showEmpty("The model returned no usable English. Try again.");
    return;
  }
  const detected =
    typeof parsed?.detectedLanguage === "string"
      ? parsed.detectedLanguage.trim()
      : "";
  if (detected && detected.toLowerCase() !== "unknown") {
    const badge = document.createElement("p");
    badge.className = "empty";
    badge.textContent = `${detected} -> English`;
    resultsEl.appendChild(badge);
  }
  const toneSelect = document.createElement("select");
  toneSelect.setAttribute("aria-label", "English tone");
  for (const tone of EXPRESS_TONES) {
    const option = document.createElement("option");
    option.value = tone;
    option.textContent = toneLabel(tone);
    toneSelect.appendChild(option);
  }
  const box = document.createElement("div");
  box.className = "rewrite";
  const renderTone = () => {
    box.textContent = String(tones[toneSelect.value] || "");
  };
  toneSelect.addEventListener("change", renderTone);
  renderTone();
  resultsEl.appendChild(toneSelect);
  resultsEl.appendChild(box);
  attachReplaceButton(
    () => box.textContent,
    targetFieldId,
    targetFrameId,
    sourceText,
    selectedRange,
  );
}

function isBackendUnavailable(error) {
  const message = String(
    typeof error === "string" ? error : error?.message || error || "",
  ).trim();
  return (
    message === "backend_unreachable" ||
    /^(failed to fetch|networkerror|load failed)$/i.test(message) ||
    error?.name === "TypeError" ||
    error?.name === "AbortError"
  );
}

function showError(error) {
  const message = String(
    typeof error === "string" ? error : error?.message || error || "",
  );
  if (isBackendUnavailable(error)) {
    setOperationStatus("no-connection");
    showEmpty("Open Lexicon to use grammar checking here.");
  } else if (message === "proofreading-paused") {
    setOperationStatus("disabled");
    showEmpty("Proofreading is paused in the extension settings.");
  } else if (message === "site-disabled") {
    setOperationStatus("disabled");
    showEmpty("Lexicon is disabled on this site.");
  } else if (message === "text-too-long") {
    setOperationStatus("error");
    showEmpty("This field is too long to check (over 50,000 characters).");
  } else {
    setOperationStatus("error");
    showEmpty(`Something went wrong: ${message}`);
  }
}

async function onProofread() {
  const text = fieldText.trim();
  const targetFieldId = selectedFieldId;
  const targetFrameId = selectedFrameId;
  if (
    !settingsLoaded ||
    currentTabId === null ||
    !text ||
    !targetFieldId ||
    settings.paused ||
    settings.siteDisabled
  ) {
    return;
  }
  if (text.length > MAX_TEXT_CHARS) {
    clearResults();
    showError("text-too-long");
    return;
  }
  setActionsEnabled(false);
  setOperationStatus("checking", { message: "I’m checking…" });
  clearResults();
  try {
    const checkResponse = await browser.runtime.sendMessage({
      type: "lexicon:check-text",
      tabId: currentTabId,
      frameId: targetFrameId,
      text,
      language: settings.proofreadLanguage || undefined,
    });
    if (!checkResponse?.ok) {
      showError(checkResponse?.error || "check_failed");
      return;
    }
    const matches = Array.isArray(checkResponse.matches)
      ? checkResponse.matches
      : [];
    const response = await sendToContent({
      type: "lexicon:highlight",
      matches,
      fieldId: targetFieldId,
    }, targetFrameId);
    if (response?.ok === false) {
      showError(response.error);
      return;
    }
    if (matches.length === 0) {
      setOperationStatus("all-clear");
      showEmpty("No issues found.");
    } else if (matches.length === 1) {
      setOperationStatus("issues", { issueCount: 1 });
      showEmpty("1 issue marked in the field. Open the badge to review.");
    } else {
      setOperationStatus("issues", { issueCount: matches.length });
      showEmpty(
        `${matches.length} issues marked in the field. Open the badge to review.`,
      );
    }
  } catch (error) {
    showError(error);
  } finally {
    refreshActions();
  }
}

async function onRewrite() {
  const text = fieldText.trim();
  const transformTextValue = (selectedText || fieldText).trim();
  const targetFieldId = selectedFieldId;
  const targetFrameId = selectedFrameId;
  if (
    !settingsLoaded ||
    currentTabId === null ||
    !text ||
    !transformTextValue ||
    !targetFieldId ||
    settings.siteDisabled
  ) {
    return;
  }
  if (rewriteToolEl.value === EXPRESS_TOOL) {
    await onExpress(
      transformTextValue,
      targetFieldId,
      targetFrameId,
      fieldText,
      selection,
    );
    return;
  }
  if (transformTextValue.length > MAX_TEXT_CHARS) {
    clearResults();
    showEmpty("Please select a shorter passage.");
    return;
  }
  setActionsEnabled(false);
  setOperationStatus("checking", {
    message: "I’m working on your selection…",
    aiBusy: true,
  });
  clearResults();
  try {
    const tool = rewriteToolEl.value;
    const response = await browser.runtime.sendMessage({
      type: "lexicon:transform-text",
      tabId: currentTabId,
      frameId: targetFrameId,
      tool,
      text: transformTextValue,
    });
    if (!response?.ok) {
      showError(response?.error || "transform_failed");
      return;
    }
    showRewrite(
      response.text,
      targetFieldId,
      targetFrameId,
      fieldText,
      selection,
      tool,
    );
    setOperationStatus("idle", { message: "I’m ready to review this." });
  } catch (error) {
    showError(error);
  } finally {
    refreshActions();
  }
}

async function onExpress(
  transformTextValue,
  targetFieldId,
  targetFrameId,
  sourceText,
  selectedRange,
) {
  if (!settingsLoaded || currentTabId === null || settings.siteDisabled) {
    return;
  }
  // Mirror the desktop entry order. Gate the tier first, then the length.
  // Neither gate sends a model request.
  if (settings.expressGate !== "run") {
    clearResults();
    showEmpty(
      settings.expressGate === "light"
        ? "Express in English needs Standard or Quality."
        : "Set up a model in Lexicon to use Express in English.",
    );
    return;
  }
  if (transformTextValue.length > EXPRESS_MAX_CHARS) {
    clearResults();
    showEmpty("Please select a sentence or short paragraph.");
    return;
  }
  setActionsEnabled(false);
  setOperationStatus("checking", {
    message: "Phrasing in English...",
    aiBusy: true,
  });
  clearResults();
  try {
    const response = await browser.runtime.sendMessage({
      type: "lexicon:transform-text",
      tabId: currentTabId,
      frameId: targetFrameId,
      tool: EXPRESS_TOOL,
      text: transformTextValue,
    });
    if (!response?.ok) {
      showError(response?.error || "transform_failed");
      return;
    }
    showExpressTones(
      {
        detectedLanguage:
          typeof response.detectedLanguage === "string"
            ? response.detectedLanguage
            : "",
        tones:
          response.tones && typeof response.tones === "object"
            ? response.tones
            : {},
      },
      targetFieldId,
      targetFrameId,
      sourceText,
      selectedRange,
    );
    setOperationStatus("idle", { message: "Pick a tone, then replace." });
  } catch (error) {
    showError(error);
  } finally {
    refreshActions();
  }
}

proofreadBtn.addEventListener("click", onProofread);
rewriteBtn.addEventListener("click", onRewrite);
fieldSelectEl.addEventListener("change", () => {
  selectField(fieldSelectEl.value);
});
pauseProofreadingEl.addEventListener("change", updatePause);
deepAutoRunEl.addEventListener("change", updateDeepAutoRun);
disableSiteEl.addEventListener("change", updateSiteDisabled);
aiSetupOpenBtn?.addEventListener("click", openAiSettingsFromPopup);
aiSetupRecheckBtn?.addEventListener("click", recheckAiStatusFromPopup);
dictionaryAddButtonEl.addEventListener("click", addDictionaryWordFromPopup);
dictionaryWordEl.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    addDictionaryWordFromPopup();
  }
});
pairingButtonEl?.addEventListener("click", pairExtensionFromPopup);
pairingCodeEl?.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    pairExtensionFromPopup();
  }
});

if (browser.storage?.onChanged?.addListener) {
  browser.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "local") return;
    if (changes.lexiconSettings) loadSettings();
    if (changes[PAIRED_TOKEN_STORAGE_KEY]) loadPairingStatus();
  });
}

renderStatus(monitor.state);
monitor.start();
renderSettings();
renderPairing();
loadPairingStatus();
loadSettings();
