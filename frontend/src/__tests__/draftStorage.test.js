// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  DOCUMENT_HISTORY_STORAGE_KEY,
  DOCUMENT_STORAGE_KEY,
  TRANSFORM_HISTORY_STORAGE_KEY,
  isQuotaExceededError,
  loadDocumentHistory,
  loadOverflowDocumentDraft,
  loadSyncDocumentDraft,
  loadTransformHistory,
  mergeDocumentHistory,
  mergeTransformHistory,
  resetDraftStorageForTests,
  safeLocalStorageSet,
  saveDocumentDraft,
  saveDocumentHistory,
  saveTransformHistory,
} from "../draftStorage.js";

function createMemoryIdb({ failWrites = false, failOpen = false } = {}) {
  const stores = new Map();

  function makeRequest(executor) {
    const req = {
      result: undefined,
      error: null,
      onsuccess: null,
      onerror: null,
      onupgradeneeded: null,
    };
    queueMicrotask(() => {
      try {
        executor(req);
      } catch (err) {
        req.error = err;
        req.onerror?.({ target: req });
      }
    });
    return req;
  }

  return {
    stores,
    open(name) {
      return makeRequest((req) => {
        if (failOpen) {
          throw new DOMException("IndexedDB blocked", "SecurityError");
        }
        if (!stores.has(name)) {
          stores.set(name, new Map());
        }
        const backing = stores.get(name);
        const db = {
          objectStoreNames: {
            contains: (storeName) => backing.has(storeName),
          },
          createObjectStore: (storeName) => {
            if (!backing.has(storeName)) {
              backing.set(storeName, new Map());
            }
          },
          close: () => {},
          transaction: (storeName) => {
            const tx = {
              error: null,
              oncomplete: null,
              onerror: null,
              onabort: null,
              objectStore: () => {
                if (!backing.has(storeName)) {
                  backing.set(storeName, new Map());
                }
                const table = backing.get(storeName);
                let pending = 0;
                const finish = () => {
                  if (pending === 0 && !tx.error) {
                    queueMicrotask(() => tx.oncomplete?.({ target: tx }));
                  }
                };
                return {
                  get(key) {
                    pending += 1;
                    return makeRequest((getReq) => {
                      pending -= 1;
                      getReq.result = table.get(key);
                      getReq.onsuccess?.({ target: getReq });
                      finish();
                    });
                  },
                  put(record) {
                    pending += 1;
                    return makeRequest((putReq) => {
                      pending -= 1;
                      if (failWrites) {
                        const err = new DOMException(
                          "IDB quota exceeded",
                          "QuotaExceededError"
                        );
                        tx.error = err;
                        putReq.error = err;
                        putReq.onerror?.({ target: putReq });
                        tx.onerror?.({ target: tx });
                        return;
                      }
                      table.set(record.key, record);
                      putReq.result = record.key;
                      putReq.onsuccess?.({ target: putReq });
                      finish();
                    });
                  },
                  delete(key) {
                    pending += 1;
                    return makeRequest((delReq) => {
                      pending -= 1;
                      table.delete(key);
                      delReq.onsuccess?.({ target: delReq });
                      finish();
                    });
                  },
                };
              },
            };
            return tx;
          },
        };
        req.result = db;
        req.onupgradeneeded?.({ target: req });
        req.onsuccess?.({ target: req });
      });
    },
  };
}

describe("draftStorage (#24A)", () => {
  beforeEach(() => {
    localStorage.clear();
    resetDraftStorageForTests();
    vi.restoreAllMocks();
  });

  it("recognizes QuotaExceededError variants cleanly", () => {
    expect(
      isQuotaExceededError(new DOMException("Full", "QuotaExceededError"))
    ).toBe(true);
    expect(
      isQuotaExceededError(
        new DOMException("Full", "NS_ERROR_DOM_QUOTA_REACHED")
      )
    ).toBe(true);
    expect(isQuotaExceededError({ code: 22 })).toBe(true);
    expect(isQuotaExceededError(new Error("localStorage quota full"))).toBe(
      true
    );
    expect(isQuotaExceededError(new Error("network failed"))).toBe(false);
  });

  it("keeps small drafts in localStorage and clears stale IndexedDB overflow", async () => {
    const idb = createMemoryIdb();
    const bigHtml = `<p><img src="data:image/png;base64,${"A".repeat(400)}"></p>`;
    await saveDocumentDraft(bigHtml, { inlineLimit: 100, idbFactory: idb });
    expect(localStorage.getItem(DOCUMENT_STORAGE_KEY)).toBeNull();
    expect(await loadOverflowDocumentDraft({ idbFactory: idb })).toBe(bigHtml);

    const smallHtml = "<p>Trimmed draft</p>";
    const smallRes = await saveDocumentDraft(smallHtml, {
      inlineLimit: 100,
      idbFactory: idb,
    });
    expect(smallRes).toEqual({
      ok: true,
      backend: "localStorage",
      error: null,
      isQuotaExceeded: false,
    });
    expect(loadSyncDocumentDraft()).toBe(smallHtml);
    expect(await loadOverflowDocumentDraft({ idbFactory: idb })).toBeNull();
  });

  it("falls back to IndexedDB on QuotaExceededError and removes stale inline copy", async () => {
    const idb = createMemoryIdb();
    localStorage.setItem(DOCUMENT_STORAGE_KEY, "<p>Old text</p>");

    const originalSetItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (k, v) {
      if (k === DOCUMENT_STORAGE_KEY && v.includes("data:image/")) {
        throw new DOMException("Quota exceeded", "QuotaExceededError");
      }
      return originalSetItem.call(this, k, v);
    });

    const imageDraft = '<p>Keep me</p><img src="data:image/png;base64,ABCD">';
    const res = await saveDocumentDraft(imageDraft, { idbFactory: idb });

    expect(res.ok).toBe(true);
    expect(res.backend).toBe("indexeddb");
    expect(localStorage.getItem(DOCUMENT_STORAGE_KEY)).toBeNull();
    expect(await loadOverflowDocumentDraft({ idbFactory: idb })).toBe(
      imageDraft
    );
  });

  it("prevents a slower large save from deleting a newer small localStorage save", async () => {
    let resolveDelayedPut;
    const baseIdb = createMemoryIdb();
    const slowIdb = {
      open(name) {
        const req = baseIdb.open(name);
        const origOnSuccess = req.onsuccess;
        return new Proxy(req, {
          set(target, prop, value) {
            if (prop === "onsuccess") {
              target.onsuccess = (ev) => {
                const db = ev.target.result;
                const origTx = db.transaction.bind(db);
                db.transaction = (storeName, mode) => {
                  const tx = origTx(storeName, mode);
                  const origStore = tx.objectStore.bind(tx);
                  tx.objectStore = () => {
                    const store = origStore();
                    const origPut = store.put.bind(store);
                    store.put = (record) => {
                      const innerReq = { onsuccess: null, onerror: null };
                      resolveDelayedPut = () => {
                        const real = origPut(record);
                        real.onsuccess = innerReq.onsuccess;
                        real.onerror = innerReq.onerror;
                      };
                      return innerReq;
                    };
                    return store;
                  };
                  return tx;
                };
                value(ev);
              };
              return true;
            }
            target[prop] = value;
            return true;
          },
          get(target, prop) {
            return prop === "onsuccess" ? origOnSuccess : target[prop];
          },
        });
      },
    };

    const pLarge = saveDocumentDraft("<p>" + "x".repeat(200) + "</p>", {
      inlineLimit: 50,
      idbFactory: slowIdb,
    });
    const pSmall = saveDocumentDraft("<p>Final small</p>", {
      inlineLimit: 50,
      idbFactory: slowIdb,
    });

    await new Promise((r) => setTimeout(r, 10));
    resolveDelayedPut?.();
    await Promise.all([pLarge, pSmall]);

    expect(localStorage.getItem(DOCUMENT_STORAGE_KEY)).toBe("<p>Final small</p>");
    expect(await loadOverflowDocumentDraft({ idbFactory: baseIdb })).toBeNull();
  });

  it("reports quota failure and preserves existing localStorage draft when both backends fail", async () => {
    const failingIdb = createMemoryIdb({ failWrites: true });
    localStorage.setItem(DOCUMENT_STORAGE_KEY, "<p>Previous saved</p>");

    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Storage full", "QuotaExceededError");
    });

    const res = await saveDocumentDraft("<p>Unsaveable image draft</p>", {
      idbFactory: failingIdb,
    });

    expect(res.ok).toBe(false);
    expect(res.backend).toBe("none");
    expect(res.isQuotaExceeded).toBe(true);
    expect(localStorage.getItem(DOCUMENT_STORAGE_KEY)).toBe(
      "<p>Previous saved</p>"
    );
  });

  it("stores documentHistory in IndexedDB, migrates legacy localStorage, and merges safely", async () => {
    const idb = createMemoryIdb();
    const legacy = [
      { id: 1, type: "draft", html: "<p>Legacy</p>", text: "Legacy", timestamp: 10 },
    ];
    localStorage.setItem(DOCUMENT_HISTORY_STORAGE_KEY, JSON.stringify(legacy));

    const migrated = await loadDocumentHistory({ idbFactory: idb });
    expect(migrated).toEqual(legacy);
    expect(localStorage.getItem(DOCUMENT_HISTORY_STORAGE_KEY)).toBeNull();

    const next = [
      {
        id: 2,
        type: "draft",
        html: '<p><img src="data:image/png;base64,BBB"></p>',
        text: "",
        timestamp: 20,
      },
      ...legacy,
    ];
    const saveRes = await saveDocumentHistory(next, { idbFactory: idb });
    expect(saveRes.ok).toBe(true);
    expect(localStorage.getItem(DOCUMENT_HISTORY_STORAGE_KEY)).toBeNull();

    const reloaded = await loadDocumentHistory({ idbFactory: idb });
    expect(reloaded).toEqual(next);

    const merged = mergeDocumentHistory(
      [{ id: 3, html: "<p>Session</p>" }],
      [{ id: 2, html: "<p>Older</p>", locked: true }],
      2
    );
    expect(merged.map((d) => d.id)).toEqual([2, 3]);
  });

  it("mergeDocumentHistory keeps up to 5 latest unlocked entries when 20 stored entries are locked", () => {
    const locked20 = Array.from({ length: 20 }, (_, i) => ({
      id: i + 1,
      html: `<p>Locked ${i + 1}</p>`,
      locked: true,
    }));
    const session6 = [26, 25, 24, 23, 22, 21].map((id) => ({
      id,
      html: `<p>Session ${id}</p>`,
      locked: false,
    }));
    const merged = mergeDocumentHistory(session6, locked20);
    expect(merged).toHaveLength(25);
    expect(merged.filter((d) => !d.locked).map((d) => d.id)).toEqual([
      26, 25, 24, 23, 22,
    ]);

    const allUnlocked30 = Array.from({ length: 30 }, (_, i) => ({
      id: 300 - i,
      html: `<p>Draft ${300 - i}</p>`,
      locked: false,
    }));
    expect(mergeDocumentHistory(allUnlocked30, [])).toHaveLength(25);
  });

  it("stores transformHistory in IndexedDB, migrates legacy localStorage, and reports quota failures", async () => {
    const idb = createMemoryIdb();
    const legacy = [
      {
        id: 1,
        type: "transform",
        tool: "Rewrite",
        sourceText: "Old source",
        resultText: "Old result",
        from: 1,
        to: 11,
        timestamp: 10,
      },
    ];
    localStorage.setItem(TRANSFORM_HISTORY_STORAGE_KEY, JSON.stringify(legacy));

    const migrated = await loadTransformHistory({ idbFactory: idb });
    expect(migrated).toEqual(legacy);
    expect(localStorage.getItem(TRANSFORM_HISTORY_STORAGE_KEY)).toBeNull();

    const updated = [
      {
        id: 2,
        type: "transform",
        tool: "Summary",
        sourceText: "A".repeat(1024),
        resultText: "B".repeat(1024),
        from: 0,
        to: 1024,
        timestamp: 20,
      },
      ...legacy,
    ];
    const saveRes = await saveTransformHistory(updated, { idbFactory: idb });
    expect(saveRes.ok).toBe(true);
    expect(saveRes.backend).toBe("indexeddb");
    expect(localStorage.getItem(TRANSFORM_HISTORY_STORAGE_KEY)).toBeNull();
    expect(await loadTransformHistory({ idbFactory: idb })).toEqual(updated);

    const merged = mergeTransformHistory(
      [
        { id: 3, tool: "Rewrite", sourceText: "S3", resultText: "R3" },
        { id: 4, tool: "Rewrite", sourceText: "S4", resultText: "R4" },
      ],
      [{ id: 2, tool: "Summary", sourceText: "S2", resultText: "R2", locked: true }],
      3
    );
    expect(merged.map((e) => e.id)).toEqual([2, 3, 4]);

    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Full", "QuotaExceededError");
    });
    const failingIdb = createMemoryIdb({ failWrites: true });
    const failRes = await saveTransformHistory(updated, {
      idbFactory: failingIdb,
    });
    expect(failRes.ok).toBe(false);
    expect(failRes.isQuotaExceeded).toBe(true);
  });

  it("safeLocalStorageSet never throws on quota errors", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Full", "QuotaExceededError");
    });
    const res = safeLocalStorageSet("lexicon:fontSize", "18");
    expect(res.ok).toBe(false);
    expect(res.isQuotaExceeded).toBe(true);
  });
});
