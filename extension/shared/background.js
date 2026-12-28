// Background service: proofread, grammar, and AI tool requests.

import "./vendor/browser-polyfill.js";
import {
  addDictionaryWord,
  checkGrammar,
  discoverBackend,
  getBackendBaseUrl,
  getDictionary,
  getAiStatus,
  getAiStatusLite,
  hasPairedExtensionToken,
  pairExtension,
  removeDictionaryWord,
  requestOpenAiSettings,
  transformText,
} from "./api.js";
import {
  EXPRESS_TOOL,
  getExpressPrompt,
  getTransformOptions,
  getTransformPrompt,
  TRANSFORM_TOOLS,
} from "./prompts.js";
import {
  EXPRESS_MAX_CHARS,
  parseExpressJson,
  resolveExpressGate,
} from "./expressParser.js";
import {
  dedupeDeepMatches,
  deepEditsToMatches,
  getDeepProofreadPrompt,
  parseDeepEdits,
  splitDeepChunks,
  validateDeepEdits,
} from "./deepProofread.js";
import {
  DEFAULT_SETTINGS,
  SETTINGS_STORAGE_KEY,
  isSiteDisabled,
  normalizeDictionary,
  normalizeDictionaryOperations,
  normalizeDictionaryRevision,
  normalizeDictionaryWord,
  normalizeSettings,
  normalizeSite,
  queueDictionaryOperation,
} from "./settings.js";

// Longest text for one request. Keep it equal to MAX_TEXT_CHARS in content.js,
// a classic script that cannot import this module.
const MAX_TEXT_CHARS = 50_000;
// The sidecar rejects a longer word. A rejected word stays first in the queue
// and blocks every later dictionary change.
const MAX_DICTIONARY_WORD_CHARS = 1024;
// A page can hold many frames, and each frame starts its own checks. These
// limits apply to all frames of a tab together.
const MAX_TAB_CHECKS = 4;
const MAX_QUEUED_TAB_CHECKS = 32;

browser.runtime.onInstalled.addListener(() => {
  console.log("[Lexicon] installed", browser.runtime.getManifest().version);
  synchronizeDictionary({ force: true }).catch(() => {});
});

if (browser.runtime.onStartup?.addListener) {
  browser.runtime.onStartup.addListener(() => {
    synchronizeDictionary({ force: true }).catch(() => {});
  });
}

// Track the frame that owns the focused editor.
const activeFrameByTab = new Map();
// Map each tab to its frame IDs and the site of each frame.
// An empty site is a frame with no host name. An undefined site is unknown.
const frameSitesByTab = new Map();

function rememberFrame(tabId, frameId, site) {
  if (!Number.isInteger(tabId) || !Number.isInteger(frameId)) return;
  let frameSites = frameSitesByTab.get(tabId);
  if (!frameSites) {
    frameSites = new Map();
    frameSitesByTab.set(tabId, frameSites);
  }
  if (site !== undefined || !frameSites.has(frameId)) {
    frameSites.set(frameId, site);
  }
}

function forgetFrame(tabId, frameId) {
  const frameSites = frameSitesByTab.get(tabId);
  if (!frameSites) return;
  frameSites.delete(frameId);
  if (frameSites.size === 0) frameSitesByTab.delete(tabId);
  if (activeFrameByTab.get(tabId) === frameId) {
    activeFrameByTab.delete(tabId);
  }
}

async function sendToFrame(tabId, frameId, message) {
  rememberFrame(tabId, frameId);
  try {
    return await browser.tabs.sendMessage(tabId, message, { frameId });
  } catch {
    forgetFrame(tabId, frameId);
    return undefined;
  }
}

// Track settings reads that failed so read paths fail closed while writes
// abort instead of overwriting stored settings.
const failedSettingsReads = new WeakSet();

async function readSettingsStrict() {
  const stored = await browser.storage.local.get(SETTINGS_STORAGE_KEY);
  return normalizeSettings(stored?.[SETTINGS_STORAGE_KEY] ?? DEFAULT_SETTINGS);
}

async function readSettings() {
  try {
    return await readSettingsStrict();
  } catch {
    const fallback = normalizeSettings({ ...DEFAULT_SETTINGS, paused: true });
    failedSettingsReads.add(fallback);
    return fallback;
  }
}

function settingsForSite(settings, site) {
  const normalizedSite = normalizeSite(site);
  const readFailed = failedSettingsReads.has(settings);
  return {
    ...settings,
    site: normalizedSite,
    paused: readFailed ? true : settings.paused,
    siteDisabled: readFailed ? true : isSiteDisabled(settings, normalizedSite),
  };
}

// An about:blank frame has no host name, but it can inherit an origin.
// The browser reports an opaque origin as the string "null".
function senderFrameSite(sender) {
  const origin = sender?.origin === "null" ? "" : sender?.origin;
  return normalizeSite(sender?.url) || normalizeSite(origin);
}

function senderSite(sender) {
  const frameSite = senderFrameSite(sender);
  if (frameSite) return frameSite;
  if (Number.isInteger(sender?.frameId) && sender.frameId !== 0) {
    return "";
  }
  return normalizeSite(sender?.tab?.url);
}

// Returns null when the site is unknown (no tab URL and no recorded frame entry),
// or "" when the frame is known to be non-http(s) or opaque-origin.
function siteForFrame(tab, frameId) {
  const frameSites = frameSitesByTab.get(tab.id);
  const hasTabUrl = typeof tab?.url === "string" && tab.url.trim().length > 0;
  const topRecord = frameSites?.get(0);
  const topSite = hasTabUrl
    ? normalizeSite(tab.url)
    : topRecord === undefined
      ? null
      : topRecord;
  if (frameId === 0) return topSite;
  const site = frameSites?.get(frameId);
  return site === undefined ? null : site;
}

const EXTENSION_PAGE_MESSAGES = new Set([
  "lexicon:content-command",
  "lexicon:get-ai-status",
  "lexicon:open-ai-settings",
  "lexicon:remove-from-dictionary",
  "lexicon:set-deep-auto-run",
  "lexicon:set-paused",
  "lexicon:set-site-disabled",
  "lexicon:sync-dictionary",
]);

// The browser sets every sender field, so a web page cannot forge them.
// The URL decides, because an extension page can also open in a tab.
function isExtensionPageSender(sender) {
  if (
    sender?.id &&
    browser.runtime?.id &&
    sender.id !== browser.runtime.id
  ) {
    return false;
  }
  return String(sender?.url || "").startsWith(browser.runtime.getURL(""));
}

async function getSettingsForSite(site) {
  return settingsForSite(await readSettings(), site);
}

async function saveSettings(settings, tabId) {
  const normalized = normalizeSettings(settings);
  await browser.storage.local.set({
    [SETTINGS_STORAGE_KEY]: normalized,
  });
  let tabs = [];
  try {
    if (Number.isInteger(tabId)) {
      const tab = await browser.tabs.get(tabId);
      tabs = tab ? [tab] : [];
    } else {
      tabs = await browser.tabs.query({});
    }
  } catch {
    tabs = [];
  }
  await Promise.all(
    tabs
      .filter((tab) => Number.isInteger(tab.id))
      .map(async (tab) => {
        const frameIds = new Set([
          0,
          ...(frameSitesByTab.get(tab.id)?.keys() || []),
        ]);
        await Promise.all(
          [...frameIds].map((frameId) => {
            const site = siteForFrame(tab, frameId);
            // Omit siteDisabled when site is unknown (e.g., after SW restart)
            // so content scripts keep using their own host name.
            return sendToFrame(tab.id, frameId, {
              type: "lexicon:settings-changed",
              settings:
                site === null
                  ? normalized
                  : {
                      ...normalized,
                      siteDisabled: isSiteDisabled(normalized, site),
                    },
            });
          }),
        );
      }),
  );
  return normalized;
}

const DICTIONARY_SYNC_COOLDOWN_MS = 3000;
let dictionaryLastSyncAt = 0;
let settingsTaskPromise = null;
let dictionarySyncPromise = null;

function validateDictionarySnapshot(snapshot) {
  if (
    !snapshot ||
    !Array.isArray(snapshot.words) ||
    !Number.isSafeInteger(Number(snapshot.revision)) ||
    Number(snapshot.revision) < 0
  ) {
    throw new Error("Invalid dictionary response");
  }
  return {
    words: normalizeDictionary(snapshot.words),
    revision: normalizeDictionaryRevision(snapshot.revision),
  };
}

// Serialize every readSettings -> saveSettings cycle on the single storage key.
function scheduleSettingsTask(task) {
  const previous = settingsTaskPromise || Promise.resolve();
  const next = previous.then(task, task);
  settingsTaskPromise = next;
  next.then(
    () => {
      if (settingsTaskPromise === next) settingsTaskPromise = null;
    },
    () => {
      if (settingsTaskPromise === next) settingsTaskPromise = null;
    },
  );
  return next;
}

function isFirefoxRuntime() {
  return (browser.runtime?.getURL?.("") || "").startsWith("moz-extension://");
}

async function needsPairing() {
  return isFirefoxRuntime() && !(await hasPairedExtensionToken());
}

async function synchronizeDictionaryCore(settings) {
  if (await needsPairing()) {
    return { settings, synced: false, lastResult: null };
  }
  await discoverBackend();
  if (!getBackendBaseUrl()) {
    return { settings, synced: false, lastResult: null };
  }

  let snapshot = validateDictionarySnapshot(await getDictionary());
  let current = normalizeSettings(settings);
  if (
    current.dictionaryMigrated &&
    snapshot.revision < current.dictionaryRevision
  ) {
    throw new Error("Stale dictionary response");
  }
  if (!current.dictionaryMigrated) {
    // Merge the old browser-local cache through idempotent delta adds before
    // the canonical revision becomes authoritative.
    for (const word of current.userDictionary) {
      snapshot = validateDictionarySnapshot(await addDictionaryWord(word));
    }
    current = {
      ...current,
      dictionaryRevision: snapshot.revision,
      dictionaryMigrated: true,
    };
    await saveSettings(current);
  }

  let lastResult = null;
  let pending = normalizeDictionaryOperations(current.pendingDictionaryOps);
  while (pending.length > 0) {
    const operation = pending[0];
    lastResult =
      operation.op === "add"
        ? await addDictionaryWord(operation.word)
        : await removeDictionaryWord(operation.word);
    snapshot = validateDictionarySnapshot(lastResult);
    if (snapshot.revision < current.dictionaryRevision) {
      throw new Error("Stale dictionary response");
    }
    pending = pending.slice(1);
    current = await saveSettings({
      ...current,
      userDictionary: snapshot.words,
      dictionaryRevision: snapshot.revision,
      pendingDictionaryOps: pending,
    });
  }

  current = await saveSettings({
    ...current,
    userDictionary: snapshot.words,
    dictionaryRevision: snapshot.revision,
    pendingDictionaryOps: pending,
  });
  return { settings: current, synced: true, lastResult };
}

function synchronizeDictionary({ force = false } = {}) {
  if (dictionarySyncPromise) return dictionarySyncPromise;
  if (
    !force &&
    dictionaryLastSyncAt > 0 &&
    Date.now() - dictionaryLastSyncAt < DICTIONARY_SYNC_COOLDOWN_MS
  ) {
    return readSettings();
  }

  const syncPromise = scheduleSettingsTask(async () => {
    const cached = await readSettings();
    if (failedSettingsReads.has(cached)) {
      return cached;
    }
    try {
      const result = await synchronizeDictionaryCore(cached);
      if (result.synced) dictionaryLastSyncAt = Date.now();
      return result.settings;
    } catch {
      // The cache and pending deltas remain available until the sidecar can
      // be reached again.
      return cached;
    }
  });
  dictionarySyncPromise = syncPromise;
  syncPromise.then(
    () => {
      if (dictionarySyncPromise === syncPromise) dictionarySyncPromise = null;
    },
    () => {
      if (dictionarySyncPromise === syncPromise) dictionarySyncPromise = null;
    },
  );
  return syncPromise;
}

async function mutateDictionary(op, value) {
  const word = normalizeDictionaryWord(value);
  if (!word || word.length > MAX_DICTIONARY_WORD_CHARS) {
    return { ok: false, error: "invalid-dictionary-word" };
  }

  return scheduleSettingsTask(async () => {
    let settings;
    try {
      settings = await readSettingsStrict();
    } catch {
      return { ok: false, error: "settings-unavailable" };
    }
    const currentWords = normalizeDictionary(settings.userDictionary);
    const key = word.toLowerCase();
    const existing = currentWords.find((item) => item.toLowerCase() === key);
    const operationWord = existing || word;
    const nextWords =
      op === "add"
        ? existing
          ? currentWords
          : [...currentWords, word]
        : currentWords.filter((item) => item.toLowerCase() !== key);

    settings = await saveSettings({
      ...settings,
      userDictionary: nextWords,
      pendingDictionaryOps: queueDictionaryOperation(
        settings.pendingDictionaryOps,
        op,
        operationWord,
      ),
    });

    let result;
    try {
      result = await synchronizeDictionaryCore(settings);
      if (result.synced) dictionaryLastSyncAt = Date.now();
    } catch {
      result = { settings, synced: false, lastResult: null };
    }

    const finalSettings = result.settings;
    const response = {
      ok: true,
      queued: !result.synced || finalSettings.pendingDictionaryOps.length > 0,
      word: result.lastResult?.word || existing || word,
      words: finalSettings.userDictionary,
      userDictionary: finalSettings.userDictionary,
      dictionaryRevision: finalSettings.dictionaryRevision,
      pendingDictionaryOps: finalSettings.pendingDictionaryOps,
    };
    if (op === "add") {
      response.added = result.lastResult
        ? Boolean(result.lastResult.added || !existing)
        : !existing;
    } else {
      response.removed = result.lastResult
        ? Boolean(result.lastResult.removed || existing)
        : Boolean(existing);
    }
    return response;
  });
}

async function resolveRequestSite(msg, sender, fromExtensionPage) {
  if (!fromExtensionPage) {
    return senderSite(sender);
  }
  const tabId = msg?.tabId;
  if (!Number.isInteger(tabId)) return "";
  let tab;
  try {
    tab = await browser.tabs.get(tabId);
  } catch {
    return "";
  }
  if (!tab) return "";
  const frameId = Number.isInteger(msg.frameId) ? msg.frameId : 0;
  return siteForFrame(tab, frameId);
}

async function sendToActiveFrame(tab, settings, message) {
  const tabId = tab.id;
  const activeFrame = activeFrameByTab.get(tabId);
  let response;
  if (Number.isInteger(activeFrame)) {
    if (!isSiteDisabled(settings, siteForFrame(tab, activeFrame))) {
      response = await sendToFrame(tabId, activeFrame, message);
      if (
        response?.ok === true ||
        response?.error === "site-disabled" ||
        response?.error === "settings-not-ready"
      ) {
        return response;
      }
    }
  }
  // Fall back to the top frame only if it is allowed.
  if (activeFrame !== 0 && !isSiteDisabled(settings, siteForFrame(tab, 0))) {
    const topResponse = await sendToFrame(tabId, 0, message);
    if (topResponse?.ok === true || response == null) return topResponse;
    response = topResponse;
  }
  return response ?? { ok: false, error: "site-disabled" };
}

async function listFieldsInFrames(tab, settings) {
  const tabId = tab.id;
  const frameIds = [...new Set([0, ...(frameSitesByTab.get(tabId)?.keys() || [])])]
    .filter((frameId) => !isSiteDisabled(settings, siteForFrame(tab, frameId)));
  if (frameIds.length === 0) {
    return { ok: false, error: "site-disabled", fields: [] };
  }
  const results = await Promise.all(
    frameIds.map(async (frameId) => ({
      frameId,
      response: await sendToFrame(tabId, frameId, {
        type: "lexicon:list-fields",
      }),
    })),
  );
  const withFields = results.find(
    ({ response }) =>
      response?.ok === true &&
      Array.isArray(response.fields) &&
      response.fields.length > 0,
  );
  if (withFields) {
    return { ...withFields.response, frameId: withFields.frameId };
  }
  const empty = results.find(({ response }) => response?.ok === true);
  if (empty) {
    return { ...empty.response, frameId: empty.frameId };
  }
  const notReady = results.find(
    ({ response }) => response?.error === "settings-not-ready",
  );
  if (notReady) {
    return { ok: false, error: "settings-not-ready", fields: [] };
  }
  return { ok: false, error: "no-content-script", fields: [] };
}

function aiStatusIsConfigured(status) {
  const preference = status?.preference || {};
  if (preference.backend === "ollama") {
    return Boolean(status?.ollama_available);
  }
  if (preference.backend === "lmstudio") {
    return Boolean(status?.lmstudio_available);
  }
  return Boolean(
    status?.models_ready?.[preference.model_key || status?.model_key],
  );
}

// Proofreading language shared with the desktop app through the
// backend preference. Cached briefly so per-keystroke checks stay
// cheap. Falls back to en-US on older backends and outages.
const LANGUAGE_CACHE_TTL_MS = 60000;
let cachedLanguage = null; // { value, at } | null

export function resetExtensionLanguageCache() {
  cachedLanguage = null;
}

function rememberLanguage(status) {
  const tag = status?.preference?.proofreading_language;
  const value =
    typeof tag === "string" && tag.trim() ? tag.trim() : "en-US";
  cachedLanguage = { value, at: Date.now() };
  return value;
}

async function extensionLanguage() {
  if (
    cachedLanguage &&
    Date.now() - cachedLanguage.at < LANGUAGE_CACHE_TTL_MS
  ) {
    return cachedLanguage.value;
  }
  if (await needsPairing()) {
    return cachedLanguage?.value || "en-US";
  }
  try {
    await discoverBackend();
    if (!getBackendBaseUrl()) {
      return cachedLanguage?.value || "en-US";
    }
    return rememberLanguage(await getAiStatusFast());
  } catch {
    return cachedLanguage?.value || "en-US";
  }
}

// Fast AI status for hot paths. Falls back to the full status on
// older backends without the lite endpoint.
async function getAiStatusFast() {
  try {
    return await getAiStatusLite();
  } catch {
    return getAiStatus();
  }
}

// Short engine readout for the popup header. Mirrors
// formatEngineTierLabel in frontend/src/lexStatus.js. Empty string
// means hide the readout.
function engineTierLabel(status) {
  try {
    if (!status || typeof status !== "object" || Array.isArray(status)) {
      return "";
    }
    if (!aiStatusIsConfigured(status)) {
      return "";
    }
    const preference =
      status.preference && typeof status.preference === "object"
        ? status.preference
        : {};
    const backend = preference.backend || "auto";
    const active = status.active_backend || "";
    if (backend === "ollama" || active === "ollama") {
      return "Ollama";
    }
    if (backend === "lmstudio" || active === "lmstudio") {
      return "LM Studio";
    }
    const key = preference.model_key || status.model_key || "2b";
    const tiers = { "0.8b": "Light", "2b": "Standard", quality: "Quality" };
    const label = tiers[key] || "Standard";
    const device = preference.device || "";
    return device ? `${label} · ${String(device).toUpperCase()}` : label;
  } catch {
    return "";
  }
}

const checksByTab = new Map();

// Run a check when its tab has a free place. Checks start in arrival order.
async function runTabCheck(tabId, check) {
  if (!Number.isInteger(tabId)) return check();
  let checks = checksByTab.get(tabId);
  if (!checks) {
    checks = { running: 0, queue: [] };
    checksByTab.set(tabId, checks);
  }
  if (checks.running < MAX_TAB_CHECKS) {
    checks.running += 1;
  } else {
    if (checks.queue.length >= MAX_QUEUED_TAB_CHECKS) {
      return { ok: false, error: "too-many-checks", matches: [] };
    }
    const hasPlace = await new Promise((resolve) => checks.queue.push(resolve));
    if (!hasPlace) {
      return { ok: false, error: "check-cancelled", matches: [] };
    }
  }
  try {
    return await check();
  } finally {
    const startNext = checks.queue.shift();
    // The next check takes this place, so the running count stays the same.
    if (startNext) startNext(true);
    else checks.running -= 1;
    if (checks.running === 0 && checksByTab.get(tabId) === checks) {
      checksByTab.delete(tabId);
    }
  }
}

function cancelTabChecks(tabId) {
  const checks = checksByTab.get(tabId);
  if (!checks) return;
  checksByTab.delete(tabId);
  for (const settle of checks.queue.splice(0)) settle(false);
}

if (browser.tabs.onRemoved) {
  browser.tabs.onRemoved.addListener((tabId) => {
    activeFrameByTab.delete(tabId);
    frameSitesByTab.delete(tabId);
    cancelTabChecks(tabId);
  });
}

if (browser.tabs.onUpdated) {
  browser.tabs.onUpdated.addListener((tabId, changeInfo) => {
    if (changeInfo?.status === "loading") {
      // Clear unconditionally because navigating to chrome:// without tabs
      // permission omits changeInfo.url.
      activeFrameByTab.delete(tabId);
      frameSitesByTab.delete(tabId);
      return;
    }
    if (typeof changeInfo?.url === "string") {
      const nextSite = normalizeSite(changeInfo.url);
      const currentTopSite = frameSitesByTab.get(tabId)?.get(0);
      if (!nextSite || nextSite !== currentTopSite) {
        activeFrameByTab.delete(tabId);
        frameSitesByTab.delete(tabId);
      }
    }
  });
}

async function proofreadTab(tabId) {
  let tab;
  try {
    tab = await browser.tabs.get(tabId);
  } catch {
    return;
  }
  const settings = await readSettings();
  if (failedSettingsReads.has(settings) || settings.paused) return;

  // Read the top frame only when the active frame has no text to check.
  // A disabled site stops the command, so it never reads a different frame.
  let response;
  let sourceFrameId;
  for (const frameId of new Set([activeFrameByTab.get(tabId) ?? 0, 0])) {
    if (isSiteDisabled(settings, siteForFrame(tab, frameId))) return;
    response = await sendToFrame(tabId, frameId, { type: "lexicon:get-text" });
    if (
      response?.error === "site-disabled" ||
      response?.error === "settings-not-ready"
    ) {
      return;
    }
    if (response?.ok) {
      sourceFrameId = frameId;
      break;
    }
  }
  if (!response?.ok) return;
  if (String(response.text || "").length > MAX_TEXT_CHARS) return;

  const result = await runTabCheck(tabId, async () => {
    if (await needsPairing()) return null;
    const current = await synchronizeDictionary({ force: true });
    if (current.paused) return null;
    await discoverBackend();
    if (!getBackendBaseUrl()) return null;
    const matches = await checkGrammar(
      response.text,
      await extensionLanguage(),
      current.userDictionary,
    );
    return { ok: true, matches };
  });
  if (!result) return;
  if (!result.ok) throw new Error(result.error);
  await sendToFrame(tabId, sourceFrameId, {
    type: "lexicon:highlight",
    matches: result.matches,
  });
}

browser.commands.onCommand.addListener(async (command) => {
  if (command !== "lexicon-proofread") return;
  try {
    const [tab] = await browser.tabs.query({
      active: true,
      currentWindow: true,
    });
    if (!tab?.id) return;
    await proofreadTab(tab.id);
  } catch (error) {
    console.error("[Lexicon] proofread failed", error);
  }
});

function updateSettingsQueued(msg, sender, buildNextSettings, siteOverride) {
  return scheduleSettingsTask(async () => {
    try {
      const settings = await readSettingsStrict();
      const saved = await saveSettings(
        buildNextSettings(settings),
        Number.isInteger(msg.tabId) ? msg.tabId : undefined,
      );
      return settingsForSite(
        saved,
        siteOverride ?? (msg.site || senderSite(sender)),
      );
    } catch (error) {
      return { ok: false, error: error?.message || "settings-save-failed" };
    }
  });
}

browser.runtime.onMessage.addListener((msg, sender) => {
  const fromExtensionPage = isExtensionPageSender(sender);
  if (EXTENSION_PAGE_MESSAGES.has(msg?.type) && !fromExtensionPage) {
    return Promise.resolve({ ok: false, error: "forbidden" });
  }
  // Every message updates the record. This restores it after the service
  // worker restarts, and replaces the site when a frame navigates.
  if (!fromExtensionPage) {
    rememberFrame(sender?.tab?.id, sender?.frameId, senderFrameSite(sender));
  }

  if (msg?.type === "lexicon:pair") {
    if (sender?.tab || !fromExtensionPage) {
      return Promise.resolve({ ok: false, error: "forbidden" });
    }
    return (async () => {
      if (typeof msg.code !== "string" || !msg.code.trim()) {
        return { ok: false, error: "Enter a pairing code." };
      }
      await discoverBackend();
      if (!getBackendBaseUrl()) {
        return { ok: false, error: "backend_unreachable" };
      }
      try {
        await pairExtension(msg.code);
        dictionaryLastSyncAt = 0;
        synchronizeDictionary({ force: true }).catch(() => {});
        return { ok: true, paired: true };
      } catch (error) {
        return {
          ok: false,
          error: error?.message || "pairing-failed",
        };
      }
    })();
  }

  if (msg?.type === "lexicon:get-pairing-status") {
    if (sender?.tab || !fromExtensionPage) {
      return Promise.resolve({ ok: false, error: "forbidden" });
    }
    return hasPairedExtensionToken()
      .then((paired) => ({ ok: true, paired }))
      .catch((error) => ({
        ok: false,
        error: error?.message || "pairing-status-failed",
      }));
  }

  if (msg?.type === "lexicon:open-ai-settings") {
    if (sender?.tab || !fromExtensionPage) {
      return Promise.resolve({ ok: false, error: "forbidden" });
    }
    return (async () => {
      await discoverBackend();
      if (!getBackendBaseUrl()) {
        return { ok: false, error: "backend_unreachable" };
      }
      try {
        const response = await requestOpenAiSettings();
        return {
          ok: true,
          queued: Boolean(response?.queued),
          desktopAvailable: Boolean(response?.desktop_available),
        };
      } catch (error) {
        if (error?.status === 404 || error?.status === 405) {
          return { ok: false, error: "unsupported" };
        }
        if (error?.status === 429) {
          return { ok: false, error: "rate_limited" };
        }
        return {
          ok: false,
          error: error?.message || "open-settings-failed",
        };
      }
    })();
  }

  if (msg?.type === "lexicon:get-ai-status") {
    return (async () => {
      if (await needsPairing()) {
        return {
          ok: false,
          error: "pairing_required",
          pairingRequired: true,
          configured: false,
        };
      }
      await discoverBackend();
      if (!getBackendBaseUrl()) {
        return { ok: false, error: "backend_unreachable", configured: false };
      }
      try {
        const status = await getAiStatusFast();
        return {
          ok: true,
          configured: aiStatusIsConfigured(status),
          express: resolveExpressGate(status),
          engine: engineTierLabel(status),
          language: rememberLanguage(status),
        };
      } catch (error) {
        return {
          ok: false,
          error: error?.message || "ai-status-unavailable",
        };
      }
    })();
  }

  if (msg?.type === "lexicon:sync-dictionary") {
    return synchronizeDictionary({ force: true }).then((settings) => {
      if (failedSettingsReads.has(settings)) {
        return { ok: false, error: "settings-unavailable" };
      }
      return {
        ok: true,
        ...settings,
        userDictionary: settings.userDictionary,
      };
    });
  }

  if (msg?.type === "lexicon:get-settings") {
    const requestedSite = fromExtensionPage ? msg.site : "";
    return (async () => {
      const settings = await synchronizeDictionary();
      const fallbackSite =
        !requestedSite &&
        fromExtensionPage &&
        !sender?.tab &&
        Number.isInteger(msg.tabId)
          ? await resolveRequestSite(
              { tabId: msg.tabId, frameId: 0 },
              sender,
              true,
            )
          : "";
      return settingsForSite(
        settings,
        requestedSite || fallbackSite || senderSite(sender),
      );
    })();
  }

  if (msg?.type === "lexicon:frame-ready") {
    return { ok: true };
  }

  if (msg?.type === "lexicon:frame-fields") {
    const tabId = sender?.tab?.id;
    const frameId = sender?.frameId;
    if (msg.hasFields && Number.isInteger(tabId) && Number.isInteger(frameId)) {
      activeFrameByTab.set(tabId, frameId);
    } else if (
      Number.isInteger(tabId) &&
      activeFrameByTab.get(tabId) === frameId
    ) {
      activeFrameByTab.delete(tabId);
    }
    return { ok: true };
  }

  if (msg?.type === "lexicon:set-paused") {
    return updateSettingsQueued(msg, sender, (settings) => ({
      ...settings,
      paused: Boolean(msg.paused),
    }));
  }

  if (msg?.type === "lexicon:set-site-disabled") {
    const site = normalizeSite(msg.site || senderSite(sender));
    if (!site) return Promise.resolve({ ok: false, error: "invalid-site" });
    return updateSettingsQueued(
      msg,
      sender,
      (settings) => {
        const disabledSites = new Set(settings.disabledSites);
        if (msg.disabled) disabledSites.add(site);
        else disabledSites.delete(site);
        return { ...settings, disabledSites: [...disabledSites] };
      },
      site,
    );
  }

  if (msg?.type === "lexicon:set-deep-auto-run") {
    return updateSettingsQueued(msg, sender, (settings) => ({
      ...settings,
      deepAutoRun: Boolean(msg.enabled),
    }));
  }

  if (msg?.type === "lexicon:active-field") {
    const tabId = sender?.tab?.id;
    if (Number.isInteger(tabId) && Number.isInteger(sender.frameId)) {
      activeFrameByTab.set(tabId, sender.frameId);
    }
    return { ok: true };
  }

  if (msg?.type === "lexicon:add-to-dictionary") {
    return mutateDictionary("add", msg.word);
  }

  if (msg?.type === "lexicon:remove-from-dictionary") {
    return mutateDictionary("remove", msg.word);
  }

  if (msg?.type === "lexicon:content-command") {
    const tabId = Number(msg.tabId);
    if (!Number.isInteger(tabId) || !msg.message) {
      return { ok: false, error: "invalid-content-command" };
    }
    if (msg.message.type === "lexicon:clear-highlights") {
      if (Number.isInteger(msg.frameId)) {
        return sendToFrame(tabId, msg.frameId, msg.message);
      }
      const targetFrameId = activeFrameByTab.get(tabId) ?? 0;
      return sendToFrame(tabId, targetFrameId, msg.message);
    }
    return (async () => {
      let tab;
      try {
        tab = await browser.tabs.get(tabId);
      } catch {
        return { ok: false, error: "site-disabled" };
      }
      if (!tab) return { ok: false, error: "site-disabled" };
      const settings = await readSettings();
      if (failedSettingsReads.has(settings)) {
        return msg.message.type === "lexicon:list-fields"
          ? { ok: false, error: "site-disabled", fields: [] }
          : { ok: false, error: "site-disabled" };
      }
      if (msg.message.type === "lexicon:list-fields") {
        return listFieldsInFrames(tab, settings);
      }
      if (Number.isInteger(msg.frameId)) {
        if (isSiteDisabled(settings, siteForFrame(tab, msg.frameId))) {
          return { ok: false, error: "site-disabled" };
        }
        return sendToFrame(tabId, msg.frameId, msg.message);
      }
      return sendToActiveFrame(tab, settings, msg.message);
    })();
  }

  if (msg?.type === "lexicon:transform-text") {
    return (async () => {
      const site = await resolveRequestSite(msg, sender, fromExtensionPage);
      const settings = await getSettingsForSite(site);
      if (settings.siteDisabled) {
        return { ok: false, error: "site-disabled" };
      }
      if (
        typeof msg.text !== "string" ||
        !msg.text.trim() ||
        !TRANSFORM_TOOLS.includes(msg.tool)
      ) {
        return { ok: false, error: "invalid-transform-request" };
      }
      if (await needsPairing()) {
        return { ok: false, error: "pairing_required" };
      }
      // Express answers in JSON with five tones. Check the length first
      // with no network, then the tier, then run one model call.
      if (msg.tool === EXPRESS_TOOL) {
        if (msg.text.length > EXPRESS_MAX_CHARS) {
          return {
            ok: false,
            error: "Please select a sentence or short paragraph.",
          };
        }
        await discoverBackend();
        if (!getBackendBaseUrl()) {
          return { ok: false, error: "backend_unreachable" };
        }
        // A failed probe must not strand a ready model. Run and let
        // the transform report real errors instead.
        const gate = await getAiStatusFast().then(resolveExpressGate, () => "run");
        if (gate !== "run") {
          return {
            ok: false,
            error:
              gate === "light"
                ? "Express in English needs Standard or Quality."
                : "Set up a model in Lexicon to use Express in English.",
          };
        }
        try {
          const parsed = parseExpressJson(
            await transformText(getExpressPrompt(), msg.text),
          );
          return {
            ok: true,
            express: true,
            detectedLanguage: parsed.detectedLanguage,
            tones: parsed.tones,
          };
        } catch (error) {
          return {
            ok: false,
            error: error?.message || "transform_failed",
          };
        }
      }
      if (msg.text.length > MAX_TEXT_CHARS) {
        return { ok: false, error: "Please select a shorter passage." };
      }
      await discoverBackend();
      if (!getBackendBaseUrl()) {
        return { ok: false, error: "backend_unreachable" };
      }
      try {
        const text = await transformText(
          getTransformPrompt(msg.tool, await extensionLanguage()),
          msg.text,
          getTransformOptions(msg.tool),
        );
        return { ok: true, text, tool: msg.tool };
      } catch (error) {
        return {
          ok: false,
          error: error?.message || "transform_failed",
        };
      }
    })();
  }

  if (msg?.type === "lexicon:deep-proofread") {
    return (async () => {
      const text = String(msg.text || "");
      if (text.length > MAX_TEXT_CHARS) {
        return { ok: false, error: "text-too-long", matches: [] };
      }
      const settings = settingsForSite(
        await synchronizeDictionary(),
        senderSite(sender),
      );
      if (settings.siteDisabled) {
        return { ok: false, error: "site-disabled", matches: [] };
      }
      if (settings.paused) {
        return { ok: false, error: "proofreading-paused", matches: [] };
      }
      if (await needsPairing()) {
        return { ok: false, error: "pairing_required", matches: [] };
      }
      if (!text.trim()) {
        return { ok: true, matches: [] };
      }
      await discoverBackend();
      if (!getBackendBaseUrl()) {
        return { ok: false, error: "backend_unreachable", matches: [] };
      }
      let status;
      try {
        status = await getAiStatusFast();
      } catch {
        return { ok: false, error: "ai-status-unavailable", matches: [] };
      }
      if (!aiStatusIsConfigured(status)) {
        return { ok: false, error: "ai-not-configured", matches: [] };
      }
      const modelKey =
        status?.preference?.model_key || status?.model_key || "2b";
      const prompt = getDeepProofreadPrompt(modelKey, rememberLanguage(status));
      const chunks = splitDeepChunks(text);
      if (chunks.length === 0) {
        return { ok: true, matches: [] };
      }
      const baseline = Array.isArray(msg.baseline) ? msg.baseline : [];
      const matches = [];
      let nextId = 0;
      try {
        for (const chunk of chunks) {
          const raw = await transformText(prompt, chunk.text);
          let items;
          try {
            items = parseDeepEdits(raw);
          } catch {
            return {
              ok: false,
              error: "deep-proofread-unusable",
              matches: [],
            };
          }
          const { edits } = validateDeepEdits(chunk.text, items);
          const converted = deepEditsToMatches({
            edits,
            chunkStart: chunk.start,
            startId: nextId,
          });
          matches.push(...converted.matches);
          nextId = converted.nextId;
        }
      } catch (error) {
        return {
          ok: false,
          error: error?.message || "transform_failed",
          matches: [],
        };
      }
      return { ok: true, matches: dedupeDeepMatches(matches, baseline) };
    })();
  }

  if (msg?.type !== "lexicon:check-text") return undefined;
  if (typeof msg.text === "string" && msg.text.length > MAX_TEXT_CHARS) {
    return Promise.resolve({ ok: false, error: "text-too-long", matches: [] });
  }
  const checkTabId = fromExtensionPage
    ? Number.isInteger(msg.tabId)
      ? msg.tabId
      : undefined
    : sender?.tab?.id;
  return runTabCheck(checkTabId, async () => {
    const site = await resolveRequestSite(msg, sender, fromExtensionPage);
    const settings = settingsForSite(
      await synchronizeDictionary(),
      site,
    );
    if (settings.siteDisabled) {
      return { ok: false, error: "site-disabled", matches: [] };
    }
    if (settings.paused) {
      return { ok: false, error: "proofreading-paused", matches: [] };
    }
    if (await needsPairing()) {
      return { ok: false, error: "pairing_required", matches: [] };
    }
    if (typeof msg.text !== "string" || !msg.text.trim()) {
      return { ok: true, matches: [] };
    }
    await discoverBackend();
    if (!getBackendBaseUrl()) {
      return { ok: false, error: "backend_unreachable", matches: [] };
    }
    try {
      const matches = await checkGrammar(
        msg.text,
        msg.language || (await extensionLanguage()),
        settings.userDictionary,
      );
      return { ok: true, matches };
    } catch (error) {
      return {
        ok: false,
        error: error?.message || "check_failed",
        matches: [],
      };
    }
  });
});
