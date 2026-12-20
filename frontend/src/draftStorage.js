// Hybrid draft persistence across localStorage and IndexedDB. Small text
// drafts stay in localStorage for synchronous first paint. Large drafts
// (typically containing base64 images) and draft history overflow to
// IndexedDB so the 5 MB localStorage quota never drops edits silently.

import { MAX_HISTORY_ITEMS, unlockedSlotsFor } from "./historyLimits.js";

export const DOCUMENT_STORAGE_KEY = "lexicon:document";
export const DOCUMENT_HISTORY_STORAGE_KEY = "lexicon:document_history";
export const TRANSFORM_HISTORY_STORAGE_KEY = "lexicon:transform_history";
export const INLINE_DRAFT_CHAR_LIMIT = 256 * 1024;

const IDB_NAME = "lexicon_storage";
const IDB_VERSION = 1;
const IDB_STORE = "kv";

const keyQueues = new Map();
const writeSequences = new Map();

/** Reset queued write state between unit tests. */
export function resetDraftStorageForTests() {
  keyQueues.clear();
  writeSequences.clear();
}

/** Return true when an error represents browser storage quota exhaustion. */
export function isQuotaExceededError(err) {
  if (!err) {
    return false;
  }
  const name = String(err.name || "");
  if (
    name === "QuotaExceededError" ||
    name === "NS_ERROR_DOM_QUOTA_REACHED"
  ) {
    return true;
  }
  if (err.code === 22 || err.code === 1014) {
    return true;
  }
  return /quota/i.test(String(err.message || ""));
}

function getLocalStorage() {
  try {
    return typeof globalThis.localStorage !== "undefined"
      ? globalThis.localStorage
      : null;
  } catch {
    return null;
  }
}

function getIdbFactory(override) {
  if (override !== undefined) {
    return override && typeof override.open === "function" ? override : null;
  }
  try {
    const idb =
      typeof globalThis.indexedDB !== "undefined" ? globalThis.indexedDB : null;
    return idb && typeof idb.open === "function" ? idb : null;
  } catch {
    return null;
  }
}

/** Read one string from localStorage, returning null if unavailable. */
export function safeLocalStorageGet(key) {
  try {
    const storage = getLocalStorage();
    return storage ? storage.getItem(key) : null;
  } catch {
    return null;
  }
}

/** Write one key to localStorage without throwing on quota or access errors. */
export function safeLocalStorageSet(key, value) {
  try {
    const storage = getLocalStorage();
    if (!storage) {
      return {
        ok: false,
        error: new Error("localStorage is unavailable"),
        isQuotaExceeded: false,
      };
    }
    storage.setItem(key, value);
    return { ok: true, error: null, isQuotaExceeded: false };
  } catch (error) {
    return {
      ok: false,
      error,
      isQuotaExceeded: isQuotaExceededError(error),
    };
  }
}

/** Remove one key from localStorage without throwing. */
export function safeLocalStorageRemove(key) {
  try {
    const storage = getLocalStorage();
    if (!storage) {
      return false;
    }
    storage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

function enqueueKey(key, task) {
  const previous = keyQueues.get(key) || Promise.resolve();
  const next = previous.then(task, task);
  keyQueues.set(
    key,
    next.catch(() => {})
  );
  return next;
}

function runIdb(idbFactory, mode, execute) {
  const factory = getIdbFactory(idbFactory);
  if (!factory) {
    return Promise.resolve({
      ok: false,
      unavailable: true,
      result: null,
      error: null,
    });
  }

  return new Promise((resolve) => {
    let settled = false;
    let db = null;
    const finish = (outcome) => {
      if (settled) {
        return;
      }
      settled = true;
      try {
        db?.close?.();
      } catch {
        // Ignore teardown failures after the transaction finishes.
      }
      resolve(outcome);
    };

    let openReq;
    try {
      openReq = factory.open(IDB_NAME, IDB_VERSION);
    } catch (error) {
      finish({ ok: false, unavailable: false, result: null, error });
      return;
    }

    openReq.onupgradeneeded = () => {
      try {
        const upgradeDb = openReq.result;
        if (upgradeDb && !upgradeDb.objectStoreNames.contains(IDB_STORE)) {
          upgradeDb.createObjectStore(IDB_STORE, { keyPath: "key" });
        }
      } catch (error) {
        finish({ ok: false, unavailable: false, result: null, error });
      }
    };

    openReq.onerror = () => {
      finish({
        ok: false,
        unavailable: false,
        result: null,
        error: openReq.error || new Error("IndexedDB open failed"),
      });
    };

    openReq.onsuccess = () => {
      db = openReq.result;
      let opResult = null;
      try {
        const tx = db.transaction(IDB_STORE, mode);
        const store = tx.objectStore(IDB_STORE);
        const req = execute(store);
        req.onsuccess = () => {
          opResult = req.result ?? null;
        };
        req.onerror = () => {
          finish({
            ok: false,
            unavailable: false,
            result: null,
            error:
              req.error || tx.error || new Error("IndexedDB request failed"),
          });
        };
        tx.oncomplete = () => {
          finish({
            ok: true,
            unavailable: false,
            result: opResult,
            error: null,
          });
        };
        tx.onerror = () => {
          finish({
            ok: false,
            unavailable: false,
            result: null,
            error:
              tx.error ||
              req.error ||
              new Error("IndexedDB transaction failed"),
          });
        };
        tx.onabort = () => {
          finish({
            ok: false,
            unavailable: false,
            result: null,
            error: tx.error || new Error("IndexedDB transaction aborted"),
          });
        };
      } catch (error) {
        finish({ ok: false, unavailable: false, result: null, error });
      }
    };
  });
}

function idbGet(key, idbFactory) {
  return runIdb(idbFactory, "readonly", (store) => store.get(key));
}

function idbPut(key, value, idbFactory) {
  return runIdb(idbFactory, "readwrite", (store) =>
    store.put({ key, value, updatedAt: Date.now() })
  );
}

function idbDelete(key, idbFactory) {
  return runIdb(idbFactory, "readwrite", (store) => store.delete(key));
}

/** Read the synchronous localStorage draft for initial editor render. */
export function loadSyncDocumentDraft() {
  return safeLocalStorageGet(DOCUMENT_STORAGE_KEY) ?? "<p></p>";
}

/** Load an overflow draft from IndexedDB when localStorage cannot hold it. */
export async function loadOverflowDocumentDraft({ idbFactory } = {}) {
  return enqueueKey(DOCUMENT_STORAGE_KEY, async () => {
    const res = await idbGet(DOCUMENT_STORAGE_KEY, idbFactory);
    if (res.ok && typeof res.result?.value === "string") {
      return res.result.value;
    }
    return null;
  });
}

/**
 * Persist the active document draft using localStorage for compact drafts
 * and IndexedDB fallback for large or quota-exceeded HTML.
 */
export async function saveDocumentDraft(
  html,
  { inlineLimit = INLINE_DRAFT_CHAR_LIMIT, idbFactory } = {}
) {
  const content = typeof html === "string" ? html : "";
  const seq = (writeSequences.get(DOCUMENT_STORAGE_KEY) || 0) + 1;
  writeSequences.set(DOCUMENT_STORAGE_KEY, seq);

  let inlineAttempt = null;
  if (content.length <= inlineLimit) {
    inlineAttempt = safeLocalStorageSet(DOCUMENT_STORAGE_KEY, content);
    if (inlineAttempt.ok) {
      // Clear any previous overflow entry only if no newer write started.
      enqueueKey(DOCUMENT_STORAGE_KEY, async () => {
        if (writeSequences.get(DOCUMENT_STORAGE_KEY) !== seq) {
          return;
        }
        await idbDelete(DOCUMENT_STORAGE_KEY, idbFactory);
      });
      return {
        ok: true,
        backend: "localStorage",
        error: null,
        isQuotaExceeded: false,
      };
    }
  }

  return enqueueKey(DOCUMENT_STORAGE_KEY, async () => {
    if (writeSequences.get(DOCUMENT_STORAGE_KEY) !== seq) {
      return {
        ok: true,
        backend: "superseded",
        error: null,
        isQuotaExceeded: false,
      };
    }

    const idbRes = await idbPut(DOCUMENT_STORAGE_KEY, content, idbFactory);
    if (idbRes.ok) {
      // Remove stale inline draft only when this write is still latest.
      if (writeSequences.get(DOCUMENT_STORAGE_KEY) === seq) {
        safeLocalStorageRemove(DOCUMENT_STORAGE_KEY);
      }
      return {
        ok: true,
        backend: "indexeddb",
        error: null,
        isQuotaExceeded: false,
      };
    }

    // Try localStorage as a last resort when IndexedDB fails or is disabled.
    if (!inlineAttempt) {
      inlineAttempt = safeLocalStorageSet(DOCUMENT_STORAGE_KEY, content);
      if (inlineAttempt.ok) {
        return {
          ok: true,
          backend: "localStorage",
          error: null,
          isQuotaExceeded: false,
        };
      }
    }

    const failure = idbRes.error || inlineAttempt?.error || null;
    return {
      ok: false,
      backend: "none",
      error: failure,
      isQuotaExceeded:
        Boolean(inlineAttempt?.isQuotaExceeded) ||
        isQuotaExceededError(idbRes.error),
    };
  });
}

function loadSyncHistoryList(key) {
  try {
    const raw = safeLocalStorageGet(key);
    if (!raw) {
      return [];
    }
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function loadHistoryList(key, { idbFactory } = {}) {
  return enqueueKey(key, async () => {
    const res = await idbGet(key, idbFactory);
    if (res.ok && Array.isArray(res.result?.value)) {
      safeLocalStorageRemove(key);
      return res.result.value;
    }

    const legacy = loadSyncHistoryList(key);
    if (legacy.length > 0) {
      const migrated = await idbPut(key, legacy, idbFactory);
      if (migrated.ok) {
        safeLocalStorageRemove(key);
      }
    }
    return legacy;
  });
}

async function saveHistoryList(key, entries, { idbFactory } = {}) {
  const list = Array.isArray(entries) ? entries : [];
  return enqueueKey(key, async () => {
    const idbRes = await idbPut(key, list, idbFactory);
    if (idbRes.ok) {
      safeLocalStorageRemove(key);
      return {
        ok: true,
        backend: "indexeddb",
        error: null,
        isQuotaExceeded: false,
      };
    }

    try {
      const serialized = JSON.stringify(list);
      const lsRes = safeLocalStorageSet(key, serialized);
      return {
        ok: lsRes.ok,
        backend: lsRes.ok ? "localStorage" : "none",
        error: lsRes.error || idbRes.error,
        isQuotaExceeded:
          lsRes.isQuotaExceeded || isQuotaExceededError(idbRes.error),
      };
    } catch (error) {
      return {
        ok: false,
        backend: "none",
        error,
        isQuotaExceeded: isQuotaExceededError(error),
      };
    }
  });
}

function mergeHistoryLists(
  sessionEntries,
  storedEntries,
  maxItems = MAX_HISTORY_ITEMS,
  { dedupeTopHtml = false } = {}
) {
  const seen = new Set();
  const locked = [];
  const unlocked = [];

  for (const list of [sessionEntries, storedEntries]) {
    for (const entry of Array.isArray(list) ? list : []) {
      if (!entry || entry.id == null || seen.has(entry.id)) {
        continue;
      }
      seen.add(entry.id);
      if (entry.locked) {
        locked.push(entry);
      } else {
        if (
          dedupeTopHtml &&
          list === sessionEntries &&
          unlocked.length === 0 &&
          Array.isArray(storedEntries) &&
          storedEntries[0]?.html === entry.html
        ) {
          continue;
        }
        unlocked.push(entry);
      }
    }
  }

  const remainingSlots = unlockedSlotsFor(maxItems, locked.length);
  return [...locked, ...unlocked.slice(0, remainingSlots)];
}

/** Read legacy document history synchronously from localStorage. */
export function loadSyncDocumentHistory() {
  return loadSyncHistoryList(DOCUMENT_HISTORY_STORAGE_KEY);
}

/**
 * Load document history from IndexedDB, migrating legacy localStorage snapshots
 * so repeated base64 snapshots do not exhaust the 5 MB origin quota.
 */
export function loadDocumentHistory(options) {
  return loadHistoryList(DOCUMENT_HISTORY_STORAGE_KEY, options);
}

/** Save document history to IndexedDB with safe localStorage fallback. */
export function saveDocumentHistory(entries, options) {
  return saveHistoryList(DOCUMENT_HISTORY_STORAGE_KEY, entries, options);
}

/**
 * Merge session draft snapshots created before hydration with stored snapshots
 * while keeping locked items pinned first and preserving at least one open slot.
 */
export function mergeDocumentHistory(
  sessionEntries,
  storedEntries,
  maxItems = MAX_HISTORY_ITEMS
) {
  return mergeHistoryLists(sessionEntries, storedEntries, maxItems, {
    dedupeTopHtml: true,
  });
}

/** Read legacy AI transform history synchronously from localStorage. */
export function loadSyncTransformHistory() {
  return loadSyncHistoryList(TRANSFORM_HISTORY_STORAGE_KEY);
}

/** Load AI transform history from IndexedDB, migrating legacy localStorage data. */
export function loadTransformHistory(options) {
  return loadHistoryList(TRANSFORM_HISTORY_STORAGE_KEY, options);
}

/** Save AI transform history to IndexedDB with safe localStorage fallback. */
export function saveTransformHistory(entries, options) {
  return saveHistoryList(TRANSFORM_HISTORY_STORAGE_KEY, entries, options);
}

/**
 * Merge session AI transform entries created before hydration with stored
 * entries while keeping locked items pinned first and preserving one open slot.
 */
export function mergeTransformHistory(
  sessionEntries,
  storedEntries,
  maxItems = MAX_HISTORY_ITEMS
) {
  return mergeHistoryLists(sessionEntries, storedEntries, maxItems, {
    dedupeTopHtml: false,
  });
}
