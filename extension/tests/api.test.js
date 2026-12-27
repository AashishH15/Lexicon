// Tests for the backend client. Run: node --test extension/tests/

import test from "node:test";
import assert from "node:assert/strict";

import {
  addDictionaryWord,
  BACKEND_PORTS,
  buildDictionaryWordRequest,
  buildGrammarRequest,
  buildTransformRequest,
  discoverBackend,
  formatMatches,
  getAuthToken,
  getBackendBaseUrl,
  getDictionary,
  hasPairedExtensionToken,
  isValidPing,
  PAIRED_TOKEN_STORAGE_KEY,
  pairExtension,
  removeDictionaryWord,
  requestOpenAiSettings,
  setAuthToken,
} from "../shared/api.js";

test("backend ports probe 18000 (packaged) before 8000 (dev launcher)", () => {
  assert.deepEqual(BACKEND_PORTS, [18000, 8000]);
});

test("isValidPing only accepts Lexicon's own ping payload", () => {
  assert.equal(isValidPing({ ok: true, app: "lexicon" }), true);
  assert.equal(isValidPing({ ok: false, app: "lexicon" }), false);
  assert.equal(isValidPing({ ok: true, app: "other" }), false);
  assert.equal(isValidPing({ status: "ok" }), false);
  assert.equal(isValidPing(null), false);
  assert.equal(isValidPing("ok"), false);
});

test("discoverBackend clears a stale connection after both probes fail", async () => {
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new Error("connection refused");
  };
  try {
    assert.equal(await discoverBackend(), null);
    assert.equal(getBackendBaseUrl(), null);
    assert.equal(getAuthToken(), null);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("grammar request matches the desktop app shape", () => {
  assert.deepEqual(buildGrammarRequest("teh cat", "en-US", ["teh"]), {
    text: "teh cat",
    language: "en-US",
    ignore: ["teh"],
  });
  assert.deepEqual(buildGrammarRequest("teh cat"), {
    text: "teh cat",
    language: "en-US",
    ignore: [],
  });
});

test("dictionary requests use the shared word payload", () => {
  assert.deepEqual(buildDictionaryWordRequest(" Lexicon "), {
    word: " Lexicon ",
  });
});

test("dictionary client reads and mutates canonical snapshots", async () => {
  const previousFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url, options });
    if (url.endsWith("/extension/ping")) {
      return {
        ok: true,
        async json() {
          return { ok: true, app: "lexicon" };
        },
      };
    }
    if (url.endsWith("/auth/handshake")) {
      return {
        ok: true,
        async json() {
          return { ok: true, token: "handshake-token-123" };
        },
      };
    }
    return {
      ok: true,
      async json() {
        return { ok: true, words: ["Lexicon"], revision: 2 };
      },
    };
  };
  try {
    await discoverBackend();
    assert.equal(getAuthToken(), "handshake-token-123");
    assert.deepEqual(await getDictionary(), {
      ok: true,
      words: ["Lexicon"],
      revision: 2,
    });
    await addDictionaryWord("New");
    await removeDictionaryWord("Old");
    assert.deepEqual(
      calls.slice(2).map(({ url, options }) => ({
        path: new URL(url).pathname,
        method: options.method || "GET",
        body: options.body ? JSON.parse(options.body) : null,
      })),
      [
        { path: "/dictionary", method: "GET", body: null },
        { path: "/dictionary/add", method: "POST", body: { word: "New" } },
        { path: "/dictionary/remove", method: "POST", body: { word: "Old" } },
      ],
    );
    for (const call of calls.slice(2)) {
      assert.equal(call.options.headers?.Authorization, "Bearer handshake-token-123");
    }
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("jsonRequest re-handshakes and retries on 401 response", async () => {
  const previousFetch = globalThis.fetch;
  let handshakeCount = 0;
  let dictionaryAttempts = 0;
  globalThis.fetch = async (url, options = {}) => {
    if (url.endsWith("/extension/ping")) {
      return {
        ok: true,
        async json() {
          return { ok: true, app: "lexicon" };
        },
      };
    }
    if (url.endsWith("/auth/handshake")) {
      handshakeCount += 1;
      return {
        ok: true,
        async json() {
          return { ok: true, token: `token-v${handshakeCount}` };
        },
      };
    }
    if (url.endsWith("/dictionary")) {
      dictionaryAttempts += 1;
      if (dictionaryAttempts === 1) {
        return {
          status: 401,
          ok: false,
          async json() {
            return { detail: "Missing or invalid bearer token" };
          },
        };
      }
      return {
        status: 200,
        ok: true,
        async json() {
          return { ok: true, words: ["Recovered"], revision: 1 };
        },
      };
    }
    throw new Error(`Unexpected url: ${url}`);
  };

  try {
    await discoverBackend();
    assert.equal(getAuthToken(), "token-v1");

    const result = await getDictionary();
    assert.deepEqual(result, { ok: true, words: ["Recovered"], revision: 1 });
    assert.equal(dictionaryAttempts, 2);
    assert.equal(getAuthToken(), "token-v2");
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("pairExtension validates the code and persists the paired token", async () => {
  const previousFetch = globalThis.fetch;
  const previousBrowser = globalThis.browser;
  const store = {};
  globalThis.browser = {
    storage: {
      local: {
        async get(key) {
          return { [key]: store[key] };
        },
        async set(value) {
          Object.assign(store, value);
        },
        async remove(key) {
          delete store[key];
        },
      },
    },
  };
  const calls = [];
  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url, options });
    if (url.endsWith("/extension/ping")) {
      return {
        ok: true,
        async json() {
          return { ok: true, app: "lexicon" };
        },
      };
    }
    if (url.endsWith("/auth/handshake")) {
      return {
        ok: false,
        status: 403,
        async json() {
          return { error: "forbidden" };
        },
      };
    }
    if (url.endsWith("/auth/pair")) {
      assert.equal(options.method, "POST");
      assert.deepEqual(JSON.parse(options.body), { code: "ABCD-EFGH" });
      return {
        ok: true,
        status: 200,
        async json() {
          return { ok: true, token: "paired-token-123" };
        },
      };
    }
    throw new Error(`Unexpected url: ${url}`);
  };
  try {
    setAuthToken(null);
    assert.equal(await hasPairedExtensionToken(), false);
    assert.deepEqual(await pairExtension(" ABCD-EFGH "), {
      ok: true,
      paired: true,
    });
    assert.equal(store[PAIRED_TOKEN_STORAGE_KEY], "paired-token-123");
    assert.equal(await hasPairedExtensionToken(), true);
    assert.equal(getAuthToken(), "paired-token-123");
    const pairCall = calls.find((call) => call.url.endsWith("/auth/pair"));
    assert.ok(pairCall);
  } finally {
    setAuthToken(null);
    globalThis.fetch = previousFetch;
    if (previousBrowser === undefined) delete globalThis.browser;
    else globalThis.browser = previousBrowser;
  }
});

test("paired token is restored from storage without a handshake", async () => {
  const previousFetch = globalThis.fetch;
  const previousBrowser = globalThis.browser;
  const store = { [PAIRED_TOKEN_STORAGE_KEY]: "restored-paired-token" };
  globalThis.browser = {
    storage: {
      local: {
        async get(key) {
          return { [key]: store[key] };
        },
        async set(value) {
          Object.assign(store, value);
        },
        async remove(key) {
          delete store[key];
        },
      },
    },
  };
  let handshakeCalls = 0;
  const dictionaryAuth = [];
  globalThis.fetch = async (url, options = {}) => {
    if (url.endsWith("/extension/ping")) {
      return {
        ok: true,
        async json() {
          return { ok: true, app: "lexicon" };
        },
      };
    }
    if (url.endsWith("/auth/handshake")) {
      handshakeCalls += 1;
      return {
        ok: false,
        status: 403,
        async json() {
          return { error: "forbidden" };
        },
      };
    }
    if (url.endsWith("/dictionary")) {
      dictionaryAuth.push(options.headers?.Authorization);
      return {
        ok: true,
        async json() {
          return { ok: true, words: [], revision: 1 };
        },
      };
    }
    throw new Error(`Unexpected url: ${url}`);
  };
  try {
    const restored = await import("../shared/api.js?restored-paired-token");
    assert.equal(await restored.discoverBackend(), "http://127.0.0.1:18000");
    assert.equal(restored.getAuthToken(), "restored-paired-token");
    await restored.getDictionary();
    assert.equal(handshakeCalls, 0);
    assert.deepEqual(dictionaryAuth, ["Bearer restored-paired-token"]);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousBrowser === undefined) delete globalThis.browser;
    else globalThis.browser = previousBrowser;
  }
});

test("401 on a paired token clears the revoked pairing", async () => {
  const previousFetch = globalThis.fetch;
  const previousBrowser = globalThis.browser;
  const store = {};
  globalThis.browser = {
    storage: {
      local: {
        async get(key) {
          return { [key]: store[key] };
        },
        async set(value) {
          Object.assign(store, value);
        },
        async remove(key) {
          delete store[key];
        },
      },
    },
  };
  globalThis.fetch = async (url) => {
    if (url.endsWith("/extension/ping")) {
      return {
        ok: true,
        async json() {
          return { ok: true, app: "lexicon" };
        },
      };
    }
    if (url.endsWith("/auth/pair")) {
      return {
        ok: true,
        status: 200,
        async json() {
          return { ok: true, token: "revoked-paired-token" };
        },
      };
    }
    if (url.endsWith("/dictionary")) {
      return {
        ok: false,
        status: 401,
        async json() {
          return { detail: "Missing or invalid bearer token" };
        },
      };
    }
    throw new Error(`Unexpected url: ${url}`);
  };
  try {
    await pairExtension("WXYZ-2345");
    assert.equal(store[PAIRED_TOKEN_STORAGE_KEY], "revoked-paired-token");
    await assert.rejects(getDictionary(), /Missing or invalid bearer token/);
    assert.equal(store[PAIRED_TOKEN_STORAGE_KEY], undefined);
    assert.equal(getAuthToken(), null);
  } finally {
    setAuthToken(null);
    globalThis.fetch = previousFetch;
    if (previousBrowser === undefined) delete globalThis.browser;
    else globalThis.browser = previousBrowser;
  }
});

test("unpaired Firefox skips /auth/handshake and protected API polling", async () => {
  const previousFetch = globalThis.fetch;
  const previousBrowser = globalThis.browser;
  const calls = [];
  globalThis.browser = {
    runtime: {
      getURL: (path = "") => `moz-extension://9a08d798-af1b-4572-95ab-9d6866517ade/${path}`,
    },
    storage: {
      local: {
        async get() {
          return {};
        },
        async set() {},
        async remove() {},
      },
    },
  };
  globalThis.fetch = async (url) => {
    calls.push(url);
    if (url.endsWith("/extension/ping")) {
      return {
        ok: true,
        async json() {
          return { ok: true, app: "lexicon" };
        },
      };
    }
    throw new Error(`Unexpected unauthenticated Firefox request: ${url}`);
  };
  try {
    const firefoxApi = await import("../shared/api.js?firefox-unpaired");
    assert.equal(await firefoxApi.discoverBackend(), "http://127.0.0.1:18000");
    assert.equal(firefoxApi.getAuthToken(), null);
    await assert.rejects(firefoxApi.getDictionary(), /pairing_required/);
    await assert.rejects(firefoxApi.getAiStatusLite(), /pairing_required/);
    assert.deepEqual(calls, ["http://127.0.0.1:18000/extension/ping"]);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousBrowser === undefined) delete globalThis.browser;
    else globalThis.browser = previousBrowser;
  }
});

test("transform request matches the desktop app shape (no model_key/backend keys)", () => {
  const body = buildTransformRequest("Rewrite this", "teh cat");
  assert.deepEqual(body, { prompt: "Rewrite this", text: "teh cat" });
  assert.equal("model_key" in body, false);
  assert.equal("backend" in body, false);
});

test("formatMatches preserves offsets and defaults missing fields", () => {
  assert.deepEqual(
    formatMatches([
      { offset: 0, length: 3, message: "Possible typo", replacements: ["the"] },
      { offset: 4, length: 3 },
    ]),
    [
      {
        offset: 0,
        length: 3,
        message: "Possible typo",
        replacements: ["the"],
        category: "",
      },
      {
        offset: 4,
        length: 3,
        message: undefined,
        replacements: [],
        category: "",
      },
    ],
  );
  assert.deepEqual(formatMatches(null), []);
  assert.deepEqual(formatMatches(undefined), []);
});

test("requestOpenAiSettings posts with bearer auth and preserves HTTP status on error", async () => {
  const previousFetch = globalThis.fetch;
  const calls = [];
  let nextStatus = 200;
  let nextBody = { ok: true, queued: true, desktop_available: true };
  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url, options });
    if (url.endsWith("/extension/ping")) {
      return {
        ok: true,
        status: 200,
        async json() {
          return { ok: true, app: "lexicon" };
        },
      };
    }
    if (url.endsWith("/auth/handshake")) {
      return {
        ok: true,
        status: 200,
        async json() {
          return { ok: true, token: "ext-token-open-ai" };
        },
      };
    }
    return {
      ok: nextStatus >= 200 && nextStatus < 300,
      status: nextStatus,
      async json() {
        return nextBody;
      },
    };
  };
  try {
    await discoverBackend();
    const ok = await requestOpenAiSettings();
    assert.deepEqual(ok, { ok: true, queued: true, desktop_available: true });
    const postCall = calls.at(-1);
    assert.equal(new URL(postCall.url).pathname, "/extension/open-ai-settings");
    assert.equal(postCall.options.method, "POST");
    assert.equal(postCall.options.headers?.Authorization, "Bearer ext-token-open-ai");
    assert.equal(postCall.options.body, undefined);

    nextStatus = 404;
    nextBody = { detail: "Not Found" };
    await assert.rejects(requestOpenAiSettings(), (error) => {
      assert.equal(error.status, 404);
      return true;
    });

    nextStatus = 429;
    nextBody = { ok: false, error: "rate_limited" };
    await assert.rejects(requestOpenAiSettings(), (error) => {
      assert.equal(error.status, 429);
      return true;
    });
  } finally {
    setAuthToken(null);
    globalThis.fetch = previousFetch;
  }
});
