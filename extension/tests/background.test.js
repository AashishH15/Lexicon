import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

globalThis.fetch = async () => {
  throw new Error("test backend unavailable");
};

const frameResponses = new Map([
  [0, { ok: true, fields: [] }],
  [2, { ok: true, fields: [{ id: "field-1" }], activeId: null }],
]);
const sentMessages = [];
let storedSettings = {};
let storedPairingToken = null;
let messageHandler;
let commandHandler;
let tabRemovedHandler;
let tabUpdatedHandler;
const POPUP_URL = "chrome-extension://test-extension/popup.html";
const POPUP_SENDER = { id: "test-extension", url: POPUP_URL };

globalThis.browser = {
  runtime: {
    id: "test-extension",
    getManifest: () => ({ version: "test" }),
    getURL: (path) => `chrome-extension://test-extension/${path}`,
    onInstalled: { addListener() {} },
    onMessage: {
      addListener(handler) {
        messageHandler = handler;
      },
    },
  },
  commands: {
    onCommand: {
      addListener(handler) {
        commandHandler = handler;
      },
    },
  },
  storage: {
    local: {
      async get(key) {
        if (key === "lexiconPairedToken") {
          return { lexiconPairedToken: storedPairingToken };
        }
        return key
          ? { [key]: storedSettings }
          : { lexiconSettings: storedSettings, lexiconPairedToken: storedPairingToken };
      },
      async set(value) {
        if (value?.lexiconSettings) storedSettings = value.lexiconSettings;
        if ("lexiconPairedToken" in (value || {})) {
          storedPairingToken = value.lexiconPairedToken;
        }
      },
      async remove(key) {
        if (key === "lexiconPairedToken") storedPairingToken = null;
      },
    },
  },
  tabs: {
    onRemoved: {
      addListener(handler) {
        tabRemovedHandler = handler;
      },
    },
    onUpdated: {
      addListener(handler) {
        tabUpdatedHandler = handler;
      },
    },
    async query() {
      return [{ id: 7, url: "https://forms.example.test" }];
    },
    async get() {
      return { id: 7, url: "https://forms.example.test" };
    },
    async sendMessage(tabId, message, options) {
      sentMessages.push({ tabId, message, options });
      if (message.type === "lexicon:list-fields") {
        return frameResponses.get(options?.frameId);
      }
      return { ok: true, selected: options?.frameId };
    },
  },
};
globalThis.chrome = { runtime: { id: "test-extension" } };

await import("../shared/background.js?background-test");

test("routes field listing to a frame that contains visible fields", async () => {
  assert.ok(messageHandler);
  await messageHandler(
    { type: "lexicon:frame-ready" },
    { tab: { id: 7 }, frameId: 0, url: "https://forms.example.test/" },
  );
  await messageHandler(
    { type: "lexicon:frame-fields", hasFields: true },
    { tab: { id: 7 }, frameId: 2, url: "https://forms.example.test/" },
  );

  const response = await messageHandler(
    {
      type: "lexicon:content-command",
      tabId: 7,
      message: { type: "lexicon:list-fields" },
    },
    POPUP_SENDER,
  );

  assert.equal(response.ok, true);
  assert.equal(response.frameId, 2);
  assert.equal(response.fields[0].id, "field-1");
});

test("routes later field commands to the selected frame", async () => {
  sentMessages.length = 0;
  const response = await messageHandler(
    {
      type: "lexicon:content-command",
      tabId: 7,
      frameId: 2,
      message: { type: "lexicon:select-field", fieldId: "field-1" },
    },
    POPUP_SENDER,
  );

  assert.deepEqual(response, { ok: true, selected: 2 });
  assert.equal(sentMessages.at(-1).options.frameId, 2);
});

test("adds dictionary words and ignores case-insensitive duplicates", async () => {
  storedSettings = {};
  const sender = { tab: { id: 7 }, frameId: 2 };
  const added = await messageHandler(
    { type: "lexicon:add-to-dictionary", word: "  Lexicon  " },
    sender,
  );
  assert.deepEqual(added, {
    ok: true,
    queued: true,
    added: true,
    word: "Lexicon",
    words: ["Lexicon"],
    userDictionary: ["Lexicon"],
    dictionaryRevision: 0,
    pendingDictionaryOps: [{ op: "add", word: "Lexicon" }],
  });
  assert.deepEqual(
    sentMessages
      .filter(({ message }) => message.type === "lexicon:settings-changed")
      .map(({ options }) => options.frameId)
      .sort((a, b) => a - b),
    [0, 2],
  );

  const duplicate = await messageHandler(
    { type: "lexicon:add-to-dictionary", word: "lexicon" },
    sender,
  );
  assert.deepEqual(duplicate, {
    ok: true,
    queued: true,
    added: false,
    word: "Lexicon",
    words: ["Lexicon"],
    userDictionary: ["Lexicon"],
    dictionaryRevision: 0,
    pendingDictionaryOps: [{ op: "add", word: "Lexicon" }],
  });
  assert.deepEqual(storedSettings.userDictionary, ["Lexicon"]);
});

test("passes the saved dictionary to grammar checks", async () => {
  const previousFetch = globalThis.fetch;
  const requests = [];
  storedSettings = {
    paused: false,
    disabledSites: [],
    userDictionary: ["Lexicon"],
  };
  globalThis.fetch = async (url, options = {}) => {
    if (url.endsWith("/extension/ping")) {
      return {
        ok: true,
        async json() {
          return { ok: true, app: "lexicon" };
        },
      };
    }
    if (url.endsWith("/grammar/check")) {
      requests.push(JSON.parse(options.body));
      return {
        ok: true,
        async json() {
          return { matches: [] };
        },
      };
    }
    throw new Error(`unexpected request: ${url}`);
  };

  try {
    const response = await messageHandler(
      { type: "lexicon:check-text", text: "Lexicon is ready." },
      { tab: { id: 7 }, frameId: 2, url: "https://forms.example.test" },
    );
    assert.deepEqual(response, { ok: true, matches: [] });
    assert.deepEqual(requests[0], {
      text: "Lexicon is ready.",
      language: "en-US",
      ignore: ["Lexicon"],
    });
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("merges the extension cache and replays offline dictionary deltas", async () => {
  const previousFetch = globalThis.fetch;
  let remoteWords = ["DesktopWord"];
  let remoteRevision = 4;

  const response = (body) => ({
    ok: true,
    async json() {
      return body;
    },
  });
  const onlineFetch = async (url, options = {}) => {
    const path = new URL(url).pathname;
    if (path === "/extension/ping") {
      return response({ ok: true, app: "lexicon" });
    }
    if (path === "/dictionary" && !options.method) {
      return response({
        ok: true,
        words: remoteWords,
        revision: remoteRevision,
      });
    }
    if (path === "/dictionary/add") {
      const { word } = JSON.parse(options.body);
      const existing = remoteWords.find(
        (item) => item.toLowerCase() === word.toLowerCase(),
      );
      if (!existing) {
        remoteWords = [...remoteWords, word];
        remoteRevision += 1;
      }
      return response({
        ok: true,
        words: remoteWords,
        revision: remoteRevision,
        word: existing || word,
        added: !existing,
      });
    }
    throw new Error(`unexpected request: ${url}`);
  };

  storedSettings = {
    paused: false,
    disabledSites: [],
    userDictionary: ["ExtensionWord"],
  };
  globalThis.fetch = onlineFetch;
  try {
    const merged = await messageHandler(
      { type: "lexicon:get-settings", site: "forms.example.test" },
      { tab: { id: 7 }, frameId: 2, url: "https://forms.example.test" },
    );
    assert.deepEqual(merged.userDictionary, [
      "DesktopWord",
      "ExtensionWord",
    ]);
    assert.equal(merged.dictionaryMigrated, true);
    assert.equal(merged.dictionaryRevision, 5);
    assert.deepEqual(remoteWords, ["DesktopWord", "ExtensionWord"]);

    globalThis.fetch = async () => {
      throw new Error("offline");
    };
    const queued = await messageHandler(
      { type: "lexicon:add-to-dictionary", word: "OfflineWord" },
      { tab: { id: 7 }, frameId: 2 },
    );
    assert.equal(queued.queued, true);
    assert.deepEqual(queued.userDictionary, [
      "DesktopWord",
      "ExtensionWord",
      "OfflineWord",
    ]);
    assert.deepEqual(queued.pendingDictionaryOps, [
      { op: "add", word: "OfflineWord" },
    ]);

    globalThis.fetch = onlineFetch;
    const replayed = await messageHandler(
      { type: "lexicon:add-to-dictionary", word: "OnlineWord" },
      { tab: { id: 7 }, frameId: 2 },
    );
    assert.equal(replayed.queued, false);
    assert.deepEqual(replayed.pendingDictionaryOps, []);
    assert.deepEqual(remoteWords, [
      "DesktopWord",
      "ExtensionWord",
      "OfflineWord",
      "OnlineWord",
    ]);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("serializes concurrent extension dictionary mutations without lost words", async () => {
  const previousFetch = globalThis.fetch;
  let remoteWords = [];
  let remoteRevision = 0;
  const response = (body) => ({
    ok: true,
    async json() {
      return body;
    },
  });
  globalThis.fetch = async (url, options = {}) => {
    const path = new URL(url).pathname;
    if (path === "/extension/ping") return response({ ok: true, app: "lexicon" });
    if (path === "/dictionary" && !options.method) {
      return response({ ok: true, words: remoteWords, revision: remoteRevision });
    }
    if (path === "/dictionary/add") {
      const { word } = JSON.parse(options.body);
      const existing = remoteWords.find(
        (item) => item.toLowerCase() === word.toLowerCase(),
      );
      if (!existing) {
        remoteWords = [...remoteWords, word];
        remoteRevision += 1;
      }
      return response({
        ok: true,
        words: remoteWords,
        revision: remoteRevision,
        word: existing || word,
        added: !existing,
      });
    }
    throw new Error(`unexpected request: ${url}`);
  };
  storedSettings = {
    paused: false,
    disabledSites: [],
    userDictionary: [],
    dictionaryRevision: 0,
    pendingDictionaryOps: [],
    dictionaryMigrated: true,
  };

  try {
    const results = await Promise.all([
      messageHandler(
        { type: "lexicon:add-to-dictionary", word: "First" },
        { tab: { id: 7 }, frameId: 0 },
      ),
      messageHandler(
        { type: "lexicon:add-to-dictionary", word: "Second" },
        { tab: { id: 7 }, frameId: 2 },
      ),
    ]);
    assert.equal(results.every((result) => result.ok), true);
    assert.deepEqual(remoteWords, ["First", "Second"]);
    assert.deepEqual(storedSettings.userDictionary, ["First", "Second"]);
    assert.deepEqual(storedSettings.pendingDictionaryOps, []);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("does not replace a newer extension cache with a stale revision", async () => {
  const previousFetch = globalThis.fetch;
  storedSettings = {
    paused: false,
    disabledSites: [],
    userDictionary: ["CachedWord"],
    dictionaryRevision: 5,
    pendingDictionaryOps: [],
    dictionaryMigrated: true,
  };
  const response = (body) => ({
    ok: true,
    async json() {
      return body;
    },
  });
  globalThis.fetch = async (url) => {
    if (new URL(url).pathname === "/extension/ping") {
      return response({ ok: true, app: "lexicon" });
    }
    return response({ ok: true, words: ["StaleWord"], revision: 4 });
  };
  try {
    const result = await messageHandler({ type: "lexicon:sync-dictionary" }, POPUP_SENDER);
    assert.equal(result.ok, true);
    assert.deepEqual(result.userDictionary, ["CachedWord"]);
    assert.equal(result.dictionaryRevision, 5);
    assert.deepEqual(storedSettings.userDictionary, ["CachedWord"]);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

function aiStatusPayload(modelKey, ready = true) {
  return {
    preference: { backend: "bundled", model_key: modelKey },
    models_ready: { [modelKey]: ready },
    model_key: modelKey,
  };
}

async function getAiStatusResponse(payload) {
  const previousFetch = globalThis.fetch;
  const response = (body) => ({
    ok: true,
    async json() {
      return body;
    },
  });
  globalThis.fetch = async (url) => {
    if (new URL(url).pathname === "/extension/ping") {
      return response({ ok: true, app: "lexicon" });
    }
    if (new URL(url).pathname === "/ai/status") {
      return response(payload);
    }
    throw new Error(`unexpected request: ${url}`);
  };
  try {
    return await messageHandler({ type: "lexicon:get-ai-status" }, POPUP_SENDER);
  } finally {
    globalThis.fetch = previousFetch;
    // Reset the probed base URL so later tests start disconnected.
    await messageHandler({ type: "lexicon:get-ai-status" }, POPUP_SENDER);
  }
}

test("get-ai-status reports the express gate for Standard", async () => {
  const result = await getAiStatusResponse(aiStatusPayload("2b"));
  assert.equal(result.ok, true);
  assert.equal(result.configured, true);
  assert.equal(result.express, "run");
});

test("get-ai-status reports the express gate for Light", async () => {
  const result = await getAiStatusResponse(aiStatusPayload("0.8b"));
  assert.equal(result.ok, true);
  assert.equal(result.express, "light");
});

test("get-ai-status reports the express gate when nothing is ready", async () => {
  const result = await getAiStatusResponse(aiStatusPayload("2b", false));
  assert.equal(result.ok, true);
  assert.equal(result.configured, false);
  assert.equal(result.express, "setup");
});

function engineStatusPayload(overrides = {}) {
  return {
    preference: { backend: "bundled", model_key: "2b", device: "gpu" },
    models_ready: { "2b": true },
    model_key: "2b",
    active_backend: "",
    ...overrides,
  };
}

test("get-ai-status reports the engine tier and device", async () => {
  const result = await getAiStatusResponse(engineStatusPayload());
  assert.equal(result.ok, true);
  assert.equal(result.engine, "Standard · GPU");
});

test("get-ai-status reports Quality and Light tiers", async () => {
  const quality = await getAiStatusResponse(
    engineStatusPayload({
      preference: { backend: "bundled", model_key: "quality", device: "cpu" },
      models_ready: { quality: true },
      model_key: "quality",
    }),
  );
  assert.equal(quality.engine, "Quality · CPU");
  const light = await getAiStatusResponse(
    engineStatusPayload({
      preference: { backend: "bundled", model_key: "0.8b", device: "gpu" },
      models_ready: { "0.8b": true },
      model_key: "0.8b",
    }),
  );
  assert.equal(light.engine, "Light · GPU");
});

test("get-ai-status names external backends instead of tiers", async () => {
  const ollama = await getAiStatusResponse(
    engineStatusPayload({
      preference: { backend: "ollama", model_key: "2b", device: "gpu" },
      ollama_available: true,
    }),
  );
  assert.equal(ollama.engine, "Ollama");
  const lmstudio = await getAiStatusResponse(
    engineStatusPayload({
      preference: { backend: "lmstudio", model_key: "2b", device: "gpu" },
      lmstudio_available: true,
    }),
  );
  assert.equal(lmstudio.engine, "LM Studio");
});

test("get-ai-status hides the engine when nothing is ready", async () => {
  const result = await getAiStatusResponse(
    engineStatusPayload({ models_ready: { "2b": false } }),
  );
  assert.equal(result.ok, true);
  assert.equal(result.engine, "");
});

function expressTones() {
  return {
    auto: "Auto text.",
    professional: "Professional text.",
    casual: "Casual text.",
    friendly: "Friendly text.",
    formal: "Formal text.",
    concise: "Concise text.",
  };
}

async function transformResponse({ status, modelText, onTransform } = {}) {
  const previousFetch = globalThis.fetch;
  storedSettings = {};
  const response = (body) => ({
    ok: true,
    async json() {
      return body;
    },
  });
  let transformCalls = 0;
  globalThis.fetch = async (url, options) => {
    const path = new URL(url).pathname;
    if (path === "/extension/ping") {
      return response({ ok: true, app: "lexicon" });
    }
    if (path === "/ai/status") {
      return response(status);
    }
    if (path === "/transform") {
      transformCalls += 1;
      if (onTransform) onTransform(JSON.parse(options.body));
      return response({ text: modelText });
    }
    throw new Error(`unexpected request: ${url}`);
  };
  try {
    const result = await messageHandler(
      { type: "lexicon:transform-text", tool: "Express in English", text: "Hola." },
      frameSender(7, 0, "https://forms.example.test/"),
    );
    return { result, transformCalls };
  } finally {
    globalThis.fetch = previousFetch;
    await messageHandler({ type: "lexicon:get-ai-status" }, POPUP_SENDER);
  }
}

test("express transform returns parsed tones on Standard", async () => {
  const raw = JSON.stringify({ detectedLanguage: "Spanish", tones: expressTones() });
  let sentPrompt = "";
  const { result, transformCalls } = await transformResponse({
    status: aiStatusPayload("2b"),
    modelText: raw,
    onTransform: (body) => {
      sentPrompt = body.prompt;
    },
  });
  assert.equal(result.ok, true);
  assert.equal(result.express, true);
  assert.equal(result.detectedLanguage, "Spanish");
  assert.deepEqual(result.tones, expressTones());
  assert.equal(transformCalls, 1);
  assert.ok(sentPrompt.includes('"detectedLanguage"'));
});

test("express transform blocks long input with no model call", async () => {
  const previousFetch = globalThis.fetch;
  let transformCalls = 0;
  globalThis.fetch = async (url) => {
    const path = new URL(url).pathname;
    if (path === "/extension/ping") {
      return { ok: true, async json() { return { ok: true, app: "lexicon" }; } };
    }
    if (path === "/transform") {
      transformCalls += 1;
      return { ok: true, async json() { return { text: "{}" }; } };
    }
    throw new Error(`unexpected request: ${url}`);
  };
  try {
    const result = await messageHandler(
      { type: "lexicon:transform-text", tool: "Express in English", text: "a".repeat(601) },
      frameSender(7, 0, "https://forms.example.test/"),
    );
    assert.equal(result.ok, false);
    assert.equal(result.error, "Please select a sentence or short paragraph.");
    assert.equal(transformCalls, 0);
  } finally {
    globalThis.fetch = previousFetch;
    await messageHandler({ type: "lexicon:get-ai-status" }, POPUP_SENDER);
  }
});

test("express transform blocks Light with no model call", async () => {
  const raw = JSON.stringify({ detectedLanguage: "Spanish", tones: expressTones() });
  let transformCalls = 0;
  const previousFetch = globalThis.fetch;
  const response = (body) => ({
    ok: true,
    async json() {
      return body;
    },
  });
  globalThis.fetch = async (url) => {
    const path = new URL(url).pathname;
    if (path === "/extension/ping") {
      return response({ ok: true, app: "lexicon" });
    }
    if (path === "/ai/status") {
      return response(aiStatusPayload("0.8b"));
    }
    if (path === "/transform") {
      transformCalls += 1;
      return response({ text: raw });
    }
    throw new Error(`unexpected request: ${url}`);
  };
  try {
    const result = await messageHandler(
      { type: "lexicon:transform-text", tool: "Express in English", text: "Hola." },
      frameSender(7, 0, "https://forms.example.test/"),
    );
    assert.equal(result.ok, false);
    assert.equal(result.error, "Express in English needs Standard or Quality.");
    assert.equal(transformCalls, 0);
  } finally {
    globalThis.fetch = previousFetch;
    await messageHandler({ type: "lexicon:get-ai-status" }, POPUP_SENDER);
  }
});

test("express transform asks for setup when nothing is ready", async () => {
  const previousFetch = globalThis.fetch;
  let transformCalls = 0;
  const response = (body) => ({
    ok: true,
    async json() {
      return body;
    },
  });
  globalThis.fetch = async (url) => {
    const path = new URL(url).pathname;
    if (path === "/extension/ping") {
      return response({ ok: true, app: "lexicon" });
    }
    if (path === "/ai/status") {
      return response(aiStatusPayload("2b", false));
    }
    if (path === "/transform") {
      transformCalls += 1;
      return response({ text: "{}" });
    }
    throw new Error(`unexpected request: ${url}`);
  };
  try {
    const result = await messageHandler(
      { type: "lexicon:transform-text", tool: "Express in English", text: "Hola." },
      frameSender(7, 0, "https://forms.example.test/"),
    );
    assert.equal(result.ok, false);
    assert.equal(
      result.error,
      "Set up a model in Lexicon to use Express in English.",
    );
    assert.equal(transformCalls, 0);
  } finally {
    globalThis.fetch = previousFetch;
    await messageHandler({ type: "lexicon:get-ai-status" }, POPUP_SENDER);
  }
});

async function deepProofreadResponse({ status, modelText, text, baseline } = {}) {
  const previousFetch = globalThis.fetch;
  storedSettings = {};
  const response = (body) => ({
    ok: true,
    async json() {
      return body;
    },
  });
  let transformCalls = 0;
  globalThis.fetch = async (url, options) => {
    const path = new URL(url).pathname;
    if (path === "/extension/ping") {
      return response({ ok: true, app: "lexicon" });
    }
    if (path === "/ai/status") {
      return response(status || aiStatusPayload("2b"));
    }
    if (path === "/transform") {
      transformCalls += 1;
      return response({ text: modelText });
    }
    throw new Error(`unexpected request: ${url}`);
  };
  try {
    const result = await messageHandler(
      {
        type: "lexicon:deep-proofread",
        text: text || "She is capable to handle the project today.",
        baseline: baseline || [],
      },
      frameSender(7, 0, "https://forms.example.test/"),
    );
    return { result, transformCalls };
  } finally {
    globalThis.fetch = previousFetch;
    await messageHandler({ type: "lexicon:get-ai-status" }, POPUP_SENDER);
  }
}

test("deep proofread returns clarity matches with absolute offsets", async () => {
  const raw = JSON.stringify([
    { source: "capable to handle", replacement: "capable of handling" },
  ]);
  const { result, transformCalls } = await deepProofreadResponse({ modelText: raw });
  assert.equal(result.ok, true);
  assert.equal(transformCalls, 1);
  assert.equal(result.matches.length, 1);
  assert.equal(result.matches[0].offset, 7);
  assert.deepEqual(result.matches[0].replacements, ["capable of handling"]);
  assert.equal(result.matches[0].rule.id, "LEXICON_DEEP");
  assert.equal(result.matches[0].deep, true);
});

test("deep proofread drops matches covered by grammar matches", async () => {
  const raw = JSON.stringify([
    { source: "capable to handle", replacement: "capable of handling" },
  ]);
  const { result } = await deepProofreadResponse({
    modelText: raw,
    baseline: [{ offset: 0, length: 40 }],
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.matches, []);
});

test("deep proofread reports unusable model output", async () => {
  const { result, transformCalls } = await deepProofreadResponse({
    modelText: "not json",
  });
  assert.equal(result.ok, false);
  assert.equal(result.error, "deep-proofread-unusable");
  assert.equal(transformCalls, 1);
});

test("deep proofread blocks when no model is ready", async () => {
  const { result, transformCalls } = await deepProofreadResponse({
    status: aiStatusPayload("2b", false),
    modelText: "[]",
  });
  assert.equal(result.ok, false);
  assert.equal(result.error, "ai-not-configured");
  assert.equal(transformCalls, 0);
});

test("deep proofread returns empty for blank text with no model call", async () => {
  const { result, transformCalls } = await deepProofreadResponse({
    text: "   ",
    modelText: "[]",
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.matches, []);
  assert.equal(transformCalls, 0);
});

test("deep auto-run toggle persists through settings", async () => {
  storedSettings = {};
  const saved = await messageHandler(
    { type: "lexicon:set-deep-auto-run", enabled: true },
    POPUP_SENDER,
  );
  assert.equal(saved.deepAutoRun, true);
  const off = await messageHandler(
    { type: "lexicon:set-deep-auto-run", enabled: false },
    POPUP_SENDER,
  );
  assert.equal(off.deepAutoRun, false);
});

async function resetLanguageCache() {
  const module = await import("../shared/background.js?background-test");
  module.resetExtensionLanguageCache();
}

function languageStatusPayload(language) {
  return {
    preference: { backend: "bundled", model_key: "2b", proofreading_language: language },
    models_ready: { "2b": true },
    model_key: "2b",
  };
}

test("check-text uses the app proofreading language", async () => {
  await resetLanguageCache();
  const previousFetch = globalThis.fetch;
  storedSettings = {};
  let requestLanguage = "";
  globalThis.fetch = async (url, options = {}) => {
    const path = new URL(url).pathname;
    if (path === "/extension/ping") {
      return { ok: true, async json() { return { ok: true, app: "lexicon" }; } };
    }
    if (path === "/ai/status") {
      return { ok: true, async json() { return languageStatusPayload("es"); } };
    }
    if (path === "/grammar/check") {
      requestLanguage = JSON.parse(options.body).language;
      return { ok: true, async json() { return { matches: [] }; } };
    }
    throw new Error(`unexpected request: ${url}`);
  };
  try {
    const response = await messageHandler(
      { type: "lexicon:check-text", text: "Hola." },
      { tab: { id: 7 }, frameId: 2, url: "https://forms.example.test" },
    );
    assert.equal(response.ok, true);
    assert.equal(requestLanguage, "es");
  } finally {
    globalThis.fetch = previousFetch;
    await resetLanguageCache();
    await messageHandler({ type: "lexicon:get-ai-status" }, POPUP_SENDER);
  }
});

test("get-ai-status reports the proofreading language", async () => {
  const result = await getAiStatusResponse(languageStatusPayload("de"));
  assert.equal(result.ok, true);
  assert.equal(result.language, "de");
});

function liteStatusPayload(language) {
  return {
    preference: {
      backend: "bundled",
      model_key: "2b",
      device: "gpu",
      proofreading_language: language,
    },
    models_ready: { "2b": true },
    model_key: "2b",
    ollama_available: false,
    lmstudio_available: false,
    active_backend: "bundled",
  };
}

async function getAiStatusWithLite({ lite, full, liteFails = false }) {
  const previousFetch = globalThis.fetch;
  storedSettings = {};
  let fullCalls = 0;
  const response = (body, ok = true) => ({
    ok,
    async json() {
      return body;
    },
  });
  globalThis.fetch = async (url) => {
    const path = new URL(url).pathname;
    if (path === "/extension/ping") {
      return response({ ok: true, app: "lexicon" });
    }
    if (path === "/ai/status/lite") {
      if (liteFails) {
        return response({ detail: "Not Found" }, false);
      }
      return response(lite);
    }
    if (path === "/ai/status") {
      fullCalls += 1;
      return response(full);
    }
    throw new Error(`unexpected request: ${url}`);
  };
  try {
    await resetLanguageCache();
    const result = await messageHandler({ type: "lexicon:get-ai-status" }, POPUP_SENDER);
    return { result, fullCalls };
  } finally {
    globalThis.fetch = previousFetch;
    await resetLanguageCache();
    await messageHandler({ type: "lexicon:get-ai-status" }, POPUP_SENDER);
  }
}

test("get-ai-status prefers the lite endpoint", async () => {
  const { result, fullCalls } = await getAiStatusWithLite({
    lite: liteStatusPayload("es"),
    full: languageStatusPayload("de"),
  });
  assert.equal(result.ok, true);
  assert.equal(result.configured, true);
  assert.equal(result.express, "run");
  assert.equal(result.engine, "Standard · GPU");
  assert.equal(result.language, "es");
  assert.equal(fullCalls, 0);
});

test("get-ai-status falls back to full status without lite", async () => {
  const { result, fullCalls } = await getAiStatusWithLite({
    lite: null,
    full: languageStatusPayload("de"),
    liteFails: true,
  });
  assert.equal(result.ok, true);
  assert.equal(result.configured, true);
  assert.equal(result.language, "de");
  assert.equal(fullCalls, 1);
});

test("transform prompts keep the draft language", async () => {
  await resetLanguageCache();
  const previousFetch = globalThis.fetch;
  storedSettings = {};
  const response = (body) => ({
    ok: true,
    async json() {
      return body;
    },
  });
  let sentPrompt = "";
  globalThis.fetch = async (url, options) => {
    const path = new URL(url).pathname;
    if (path === "/extension/ping") {
      return response({ ok: true, app: "lexicon" });
    }
    if (path === "/ai/status") {
      return response(languageStatusPayload("es"));
    }
    if (path === "/transform") {
      sentPrompt = JSON.parse(options.body).prompt;
      return response({ text: "Hola reescrito." });
    }
    throw new Error(`unexpected request: ${url}`);
  };
  try {
    const result = await messageHandler(
      { type: "lexicon:transform-text", tool: "Professional", text: "Hola." },
      frameSender(7, 0, "https://forms.example.test/"),
    );
    assert.equal(result.ok, true);
    assert.ok(sentPrompt.includes("Spanish"));
    assert.ok(sentPrompt.includes("Do not translate"));
  } finally {
    globalThis.fetch = previousFetch;
    await resetLanguageCache();
    await messageHandler({ type: "lexicon:get-ai-status" }, POPUP_SENDER);
  }
});

test("Structure tools transform with correct low temperatures", async () => {
  const previousFetch = globalThis.fetch;
  const response = (body) => ({
    ok: true,
    async json() {
      return body;
    },
  });
  const sentBodies = {};
  globalThis.fetch = async (url, options = {}) => {
    const path = new URL(url).pathname;
    if (path === "/extension/ping") {
      return response({ ok: true, app: "lexicon" });
    }
    if (path.startsWith("/ai/status")) {
      return response({ ok: true, language: "en-US" });
    }
    if (path === "/transform") {
      const parsed = JSON.parse(options.body);
      sentBodies[parsed.prompt.slice(0, 10)] = parsed;
      return response({ text: "Structured output" });
    }
    throw new Error(`unexpected request: ${url}`);
  };
  try {
    for (const tool of ["Summary", "Key Points", "List"]) {
      const result = await messageHandler(
        { type: "lexicon:transform-text", tool, text: "Some raw content to structure." },
        frameSender(7, 0, "https://forms.example.test/"),
      );
      assert.equal(result.ok, true);
      assert.equal(result.text, "Structured output");
    }
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("concurrent settings toggles and dictionary mutations preserve all updates", async () => {
  const previousGet = globalThis.browser.storage.local.get;
  const previousSet = globalThis.browser.storage.local.set;
  const delay = () => new Promise((resolve) => setTimeout(resolve, 10));

  storedSettings = {
    paused: false,
    deepAutoRun: false,
    disabledSites: [],
    userDictionary: [],
  };
  globalThis.browser.storage.local.get = async (key) => {
    await delay();
    return previousGet(key);
  };
  globalThis.browser.storage.local.set = async (value) => {
    await delay();
    return previousSet(value);
  };

  try {
    await Promise.all([
      messageHandler({ type: "lexicon:set-paused", paused: true }, POPUP_SENDER),
      messageHandler(
        { type: "lexicon:set-site-disabled", site: "example.com", disabled: true },
        POPUP_SENDER,
      ),
      messageHandler({ type: "lexicon:set-deep-auto-run", enabled: true }, POPUP_SENDER),
      messageHandler({ type: "lexicon:add-to-dictionary", word: "LexiconWord" }, {}),
    ]);

    assert.equal(storedSettings.paused, true);
    assert.deepEqual(storedSettings.disabledSites, ["example.com"]);
    assert.equal(storedSettings.deepAutoRun, true);
    assert.deepEqual(storedSettings.userDictionary, ["LexiconWord"]);
  } finally {
    globalThis.browser.storage.local.get = previousGet;
    globalThis.browser.storage.local.set = previousSet;
  }
});

test("set-paused running concurrently with sync-dictionary still syncs and keeps pause", async () => {
  const previousGet = globalThis.browser.storage.local.get;
  const previousSet = globalThis.browser.storage.local.set;
  const previousFetch = globalThis.fetch;
  const delay = () => new Promise((resolve) => setTimeout(resolve, 10));

  storedSettings = {
    paused: false,
    deepAutoRun: false,
    disabledSites: [],
    userDictionary: [],
    dictionaryMigrated: true,
    dictionaryRevision: 0,
  };
  globalThis.browser.storage.local.get = async (key) => {
    await delay();
    return previousGet(key);
  };
  globalThis.browser.storage.local.set = async (value) => {
    await delay();
    return previousSet(value);
  };
  globalThis.fetch = async (url) => {
    const path = new URL(url).pathname;
    if (path === "/extension/ping") {
      return { ok: true, async json() { return { ok: true, app: "lexicon" }; } };
    }
    if (path === "/dictionary") {
      return { ok: true, async json() { return { ok: true, words: ["SyncedWord"], revision: 2 }; } };
    }
    throw new Error(`unexpected request: ${url}`);
  };

  try {
    const [pauseRes, syncRes] = await Promise.all([
      messageHandler({ type: "lexicon:set-paused", paused: true }, POPUP_SENDER),
      messageHandler({ type: "lexicon:sync-dictionary" }, POPUP_SENDER),
    ]);
    assert.equal(pauseRes.paused, true);
    assert.equal(syncRes.ok, true);
    assert.equal(storedSettings.paused, true);
    assert.ok(storedSettings.userDictionary.includes("SyncedWord"));
  } finally {
    globalThis.browser.storage.local.get = previousGet;
    globalThis.browser.storage.local.set = previousSet;
    globalThis.fetch = previousFetch;
  }
});

test("pairing messages exchange a code and store the paired token", async () => {
  const previousFetch = globalThis.fetch;
  const previousToken = storedPairingToken;
  const calls = [];
  const response = (body, ok = true, status = 200) => ({
    ok,
    status,
    async json() {
      return body;
    },
  });
  globalThis.fetch = async (url, options = {}) => {
    const path = new URL(url).pathname;
    calls.push({ path, options });
    if (path === "/extension/ping") {
      return response({ ok: true, app: "lexicon" });
    }
    if (path === "/auth/handshake") {
      return response({ error: "forbidden" }, false, 403);
    }
    if (path === "/auth/pair") {
      const body = JSON.parse(options.body);
      if (body.code !== "ABCD-EFGH") {
        return response({ error: "invalid_pairing_code" }, false, 403);
      }
      return response({ ok: true, token: "paired-token-bg" });
    }
    throw new Error(`unexpected request: ${url}`);
  };
  try {
    storedPairingToken = null;
    const api = await import("../shared/api.js");
    api.setAuthToken(null);

    const initialStatus = await messageHandler(
      { type: "lexicon:get-pairing-status" },
      POPUP_SENDER,
    );
    assert.deepEqual(initialStatus, { ok: true, paired: false });

    const invalid = await messageHandler(
      { type: "lexicon:pair", code: "AAAA-AAAA" },
      POPUP_SENDER,
    );
    assert.equal(invalid.ok, false);
    assert.match(invalid.error, /Invalid or expired pairing code/);
    assert.equal(storedPairingToken, null);

    const paired = await messageHandler(
      { type: "lexicon:pair", code: "ABCD-EFGH" },
      POPUP_SENDER,
    );
    assert.deepEqual(paired, { ok: true, paired: true });
    assert.equal(storedPairingToken, "paired-token-bg");
    assert.equal(api.getAuthToken(), "paired-token-bg");
    assert.ok(calls.some((call) => call.path === "/auth/pair"));

    const status = await messageHandler(
      { type: "lexicon:get-pairing-status" },
      POPUP_SENDER,
    );
    assert.deepEqual(status, { ok: true, paired: true });
  } finally {
    storedPairingToken = previousToken;
    const api = await import("../shared/api.js");
    api.setAuthToken(null);
    globalThis.fetch = previousFetch;
  }
});

test("pairing messages reject content script senders", async () => {
  const previousFetch = globalThis.fetch;
  const previousToken = storedPairingToken;
  let fetchCalled = false;
  globalThis.fetch = async () => {
    fetchCalled = true;
    throw new Error("must not call backend for content script sender");
  };
  try {
    storedPairingToken = "existing-paired-token";
    const tabSender = { tab: { id: 7 } };

    const status = await messageHandler(
      { type: "lexicon:get-pairing-status" },
      tabSender,
    );
    assert.deepEqual(status, { ok: false, error: "forbidden" });

    const pair = await messageHandler(
      { type: "lexicon:pair", code: "ABCD-EFGH" },
      tabSender,
    );
    assert.deepEqual(pair, { ok: false, error: "forbidden" });
    assert.equal(fetchCalled, false);
    assert.equal(storedPairingToken, "existing-paired-token");
  } finally {
    storedPairingToken = previousToken;
    globalThis.fetch = previousFetch;
  }
});

test("pairing messages reject empty and undefined senders", async () => {
  const previousFetch = globalThis.fetch;
  const previousToken = storedPairingToken;
  let fetchCalled = false;
  globalThis.fetch = async () => {
    fetchCalled = true;
    throw new Error("must not call backend for missing sender URL");
  };
  try {
    storedPairingToken = "existing-paired-token";
    for (const sender of [{}, undefined]) {
      const status = await messageHandler(
        { type: "lexicon:get-pairing-status" },
        sender,
      );
      assert.deepEqual(status, { ok: false, error: "forbidden" });

      const pair = await messageHandler(
        { type: "lexicon:pair", code: "ABCD-EFGH" },
        sender,
      );
      assert.deepEqual(pair, { ok: false, error: "forbidden" });
    }
    assert.equal(fetchCalled, false);
    assert.equal(storedPairingToken, "existing-paired-token");
  } finally {
    storedPairingToken = previousToken;
    globalThis.fetch = previousFetch;
  }
});

const EXTENSION_PAGE_REQUESTS = [
  {
    type: "lexicon:content-command",
    tabId: 7,
    message: { type: "lexicon:get-text" },
  },
  { type: "lexicon:set-site-disabled", site: "victim.test", disabled: true },
  { type: "lexicon:set-paused", paused: true },
  { type: "lexicon:set-deep-auto-run", enabled: true },
  { type: "lexicon:remove-from-dictionary", word: "Keep" },
  { type: "lexicon:sync-dictionary" },
  { type: "lexicon:get-ai-status" },
];

function guardSettings() {
  return {
    paused: false,
    deepAutoRun: false,
    disabledSites: [],
    userDictionary: ["Keep"],
  };
}

// Returns the response and every side effect the background produced.
async function sendAndRecord(message, sender) {
  const previousFetch = globalThis.fetch;
  const previousSet = globalThis.browser.storage.local.set;
  const effects = [];
  storedSettings = guardSettings();
  sentMessages.length = 0;
  globalThis.fetch = async (url) => {
    effects.push(`fetch ${url}`);
    throw new Error("offline");
  };
  globalThis.browser.storage.local.set = async (value) => {
    effects.push("storage");
    return previousSet(value);
  };
  try {
    const response = await messageHandler(message, sender);
    effects.push(...sentMessages.map((sent) => `tab ${sent.message.type}`));
    return { response, effects };
  } finally {
    globalThis.fetch = previousFetch;
    globalThis.browser.storage.local.set = previousSet;
  }
}

const UNTRUSTED_SENDERS = {
  "a content script": {
    id: "test-extension",
    tab: { id: 7 },
    frameId: 0,
    url: "https://forms.example.test/",
  },
  "a tab without a URL": { id: "test-extension", tab: { id: 7 }, frameId: 0 },
  "a URL that only contains the extension origin": {
    id: "test-extension",
    tab: { id: 7 },
    frameId: 0,
    url: `https://evil.test/${POPUP_URL}`,
  },
  "an extension ID with a matching prefix": {
    id: "test-extension",
    tab: { id: 7 },
    frameId: 0,
    url: "chrome-extension://test-extension-other/popup.html",
  },
  "a web URL without a tab": {
    id: "test-extension",
    url: "https://forms.example.test/",
  },
  "another extension": { id: "other-extension", url: POPUP_URL },
  "an empty sender object": {},
  "an undefined sender": undefined,
};

for (const [name, sender] of Object.entries(UNTRUSTED_SENDERS)) {
  test(`extension page messages reject ${name}`, async () => {
    for (const message of EXTENSION_PAGE_REQUESTS) {
      const { response, effects } = await sendAndRecord(message, sender);
      assert.deepEqual(
        response,
        { ok: false, error: "forbidden" },
        `${message.type} must be forbidden`,
      );
      assert.deepEqual(effects, [], `${message.type} must have no effect`);
      assert.deepEqual(storedSettings, guardSettings());
    }
  });
}

const EXTENSION_PAGE_SENDERS = {
  "the toolbar popup": POPUP_SENDER,
  "an extension page in a tab": {
    id: "test-extension",
    tab: { id: 9, url: POPUP_URL },
    frameId: 0,
    url: POPUP_URL,
  },
};

for (const [name, sender] of Object.entries(EXTENSION_PAGE_SENDERS)) {
  test(`extension page messages accept ${name}`, async () => {
    for (const message of EXTENSION_PAGE_REQUESTS) {
      const { response } = await sendAndRecord(message, sender);
      assert.notEqual(response?.error, "forbidden", message.type);
      if (message.type === "lexicon:set-paused") {
        assert.equal(storedSettings.paused, true);
      }
      if (message.type === "lexicon:set-site-disabled") {
        assert.deepEqual(storedSettings.disabledSites, ["victim.test"]);
      }
      if (message.type === "lexicon:set-deep-auto-run") {
        assert.equal(storedSettings.deepAutoRun, true);
      }
      if (message.type === "lexicon:remove-from-dictionary") {
        assert.deepEqual(storedSettings.userDictionary, []);
      }
    }
  });
}

test("get-settings uses the requested site only for extension pages", async () => {
  storedSettings = { ...guardSettings(), disabledSites: ["other.test"] };
  const request = { type: "lexicon:get-settings", site: "other.test" };

  const fromPage = await messageHandler(
    request,
    UNTRUSTED_SENDERS["a content script"],
  );
  assert.equal(fromPage.site, "forms.example.test");
  assert.equal(fromPage.siteDisabled, false);

  const fromPopup = await messageHandler(
    request,
    EXTENSION_PAGE_SENDERS["the toolbar popup"],
  );
  assert.equal(fromPopup.site, "other.test");
  assert.equal(fromPopup.siteDisabled, true);
});

function frameSender(tabId, frameId, url, origin) {
  return { id: "test-extension", tab: { id: tabId }, frameId, url, origin };
}

async function withTab(tab, reply, run) {
  const { tabs } = globalThis.browser;
  const previous = { ...tabs };
  tabs.query = async () => [tab];
  tabs.get = async () => tab;
  tabs.sendMessage = async (tabId, message, options) => {
    sentMessages.push({ tabId, message, options });
    return reply(message, options.frameId);
  };
  sentMessages.length = 0;
  try {
    return await run();
  } finally {
    Object.assign(tabs, previous);
  }
}

// Saves the disabled sites from the popup. Returns siteDisabled for each frame.
async function broadcastDisabledSite(tab, site) {
  storedSettings = guardSettings();
  await withTab(
    tab,
    () => ({ ok: true }),
    () =>
      messageHandler(
        { type: "lexicon:set-site-disabled", site, disabled: true },
        EXTENSION_PAGE_SENDERS["the toolbar popup"],
      ),
  );
  return Object.fromEntries(
    sentMessages
      .filter(({ message }) => message.type === "lexicon:settings-changed")
      .map(({ message, options }) => [
        options.frameId,
        message.settings.siteDisabled,
      ]),
  );
}

test("settings broadcasts compute siteDisabled for each frame", async () => {
  const tab = { id: 101, url: "https://top.test/page" };
  const ready = { type: "lexicon:frame-ready" };
  await messageHandler(ready, frameSender(101, 0, "https://top.test/page"));
  await messageHandler(ready, frameSender(101, 2, "https://embed.test/editor"));

  assert.deepEqual(await broadcastDisabledSite(tab, "top.test"), {
    0: true,
    2: false,
  });
  assert.deepEqual(await broadcastDisabledSite(tab, "embed.test"), {
    0: false,
    2: true,
  });
});

test("settings broadcasts use recorded frame sites without a tab URL", async () => {
  const ready = { type: "lexicon:frame-ready" };
  await messageHandler(ready, frameSender(102, 0, "https://top.test/"));
  await messageHandler(ready, frameSender(102, 2, "https://embed.test/"));

  assert.deepEqual(await broadcastDisabledSite({ id: 102 }, "embed.test"), {
    0: false,
    2: true,
  });
});

test("settings broadcasts resolve frames that have no host name", async () => {
  const tab = { id: 103, url: "https://top.test/" };
  const ready = { type: "lexicon:frame-ready" };
  await messageHandler(ready, frameSender(103, 0, "https://top.test/"));
  await messageHandler(
    ready,
    frameSender(103, 2, "about:blank", "https://embed.test"),
  );
  await messageHandler(ready, frameSender(103, 3, "about:srcdoc", "null"));

  assert.deepEqual(await broadcastDisabledSite(tab, "embed.test"), {
    0: false,
    2: true,
    3: true,
  });
  assert.deepEqual(await broadcastDisabledSite(tab, "top.test"), {
    0: true,
    2: false,
    3: true,
  });
  assert.deepEqual(await broadcastDisabledSite({ id: 103 }, "top.test"), {
    0: true,
    2: false,
    3: true,
  });
});

test("every content script message records the frame site", async () => {
  const messages = [
    { type: "lexicon:frame-ready" },
    { type: "lexicon:frame-fields", hasFields: true },
    { type: "lexicon:active-field" },
    { type: "lexicon:get-settings" },
    { type: "lexicon:check-text", text: "" },
    { type: "lexicon:deep-proofread", text: "" },
    { type: "lexicon:transform-text", text: "" },
    { type: "lexicon:add-to-dictionary", word: "" },
  ];
  for (const [index, message] of messages.entries()) {
    const tab = { id: 200 + index, url: "https://top.test/" };
    await messageHandler(message, frameSender(tab.id, 2, "https://embed.test/"));
    assert.deepEqual(
      await broadcastDisabledSite(tab, "embed.test"),
      { 0: false, 2: true },
      `${message.type} must record the frame site`,
    );
  }
});

test("a frame that navigates replaces its recorded site", async () => {
  const tab = { id: 104, url: "https://top.test/" };
  await messageHandler(
    { type: "lexicon:frame-ready" },
    frameSender(104, 2, "https://embed.test/"),
  );
  await messageHandler(
    { type: "lexicon:active-field" },
    frameSender(104, 2, "https://next.test/"),
  );

  assert.deepEqual(await broadcastDisabledSite(tab, "embed.test"), {
    0: false,
    2: false,
  });
  assert.deepEqual(await broadcastDisabledSite(tab, "next.test"), {
    0: false,
    2: true,
  });
});

test("the tab URL overrides an old recorded site for the top frame", async () => {
  await messageHandler(
    { type: "lexicon:frame-ready" },
    frameSender(105, 0, "https://old.test/"),
  );
  assert.deepEqual(
    await broadcastDisabledSite({ id: 105, url: "https://top.test/" }, "top.test"),
    { 0: true },
  );
});

test("settings broadcasts disable a frame with no known site and content-command rejects it", async () => {
  const tab = { id: 106, url: "https://top.test/" };
  const blocked = await withTab(tab, () => ({ ok: true }), () =>
    messageHandler(
      {
        type: "lexicon:content-command",
        tabId: 106,
        frameId: 4,
        message: { type: "lexicon:get-text" },
      },
      EXTENSION_PAGE_SENDERS["the toolbar popup"],
    ),
  );
  assert.deepEqual(blocked, { ok: false, error: "site-disabled" });
  // Ensure clear-highlights still works on unknown/disabled frames.
  const cleared = await withTab(tab, () => ({ ok: true }), () =>
    messageHandler(
      {
        type: "lexicon:content-command",
        tabId: 106,
        frameId: 4,
        message: { type: "lexicon:clear-highlights" },
      },
      EXTENSION_PAGE_SENDERS["the toolbar popup"],
    ),
  );
  assert.equal(cleared.ok, true);
  assert.deepEqual(await broadcastDisabledSite(tab, "top.test"), {
    0: true,
    4: undefined,
  });
});

// Runs the shortcut with an active field in frame 2. Returns the proofread traffic.
async function runShortcut({ tabId, disabledSites, reply }) {
  const previousFetch = globalThis.fetch;
  const tab = { id: tabId, url: "https://top.test/" };
  const checkedTexts = [];
  await messageHandler(
    { type: "lexicon:frame-ready" },
    frameSender(tabId, 0, "https://top.test/"),
  );
  await messageHandler(
    { type: "lexicon:active-field" },
    frameSender(tabId, 2, "https://embed.test/"),
  );
  storedSettings = { ...guardSettings(), disabledSites };
  globalThis.fetch = async (url, options = {}) => {
    const path = new URL(url).pathname;
    const body = {
      "/extension/ping": { ok: true, app: "lexicon" },
      "/dictionary": { ok: true, words: [], revision: 1 },
      "/dictionary/add": { ok: true, words: ["Keep"], revision: 1 },
      "/ai/status": languageStatusPayload("en-US"),
      "/grammar/check": { matches: [] },
    }[path];
    if (!body) throw new Error(`unexpected request: ${url}`);
    if (path === "/grammar/check") {
      checkedTexts.push(JSON.parse(options.body).text);
    }
    return { ok: true, async json() { return body; } };
  };
  try {
    await withTab(tab, reply, () => commandHandler("lexicon-proofread"));
  } finally {
    globalThis.fetch = previousFetch;
    await resetLanguageCache();
    await messageHandler({ type: "lexicon:get-ai-status" }, POPUP_SENDER);
  }
  const framesFor = (type) =>
    sentMessages
      .filter(({ message }) => message.type === type)
      .map(({ options }) => options.frameId);
  return {
    read: framesFor("lexicon:get-text"),
    highlighted: framesFor("lexicon:highlight"),
    checkedTexts,
  };
}

const textFromEveryFrame = (message, frameId) =>
  message.type === "lexicon:get-text"
    ? { ok: true, text: `Text from frame ${frameId}.` }
    : { ok: true };

test("the shortcut checks an enabled subframe on a disabled top site", async () => {
  assert.deepEqual(
    await runShortcut({
      tabId: 111,
      disabledSites: ["top.test"],
      reply: textFromEveryFrame,
    }),
    { read: [2], highlighted: [2], checkedTexts: ["Text from frame 2."] },
  );
});

test("the shortcut stops at a disabled active subframe", async () => {
  assert.deepEqual(
    await runShortcut({
      tabId: 112,
      disabledSites: ["embed.test"],
      reply: textFromEveryFrame,
    }),
    { read: [], highlighted: [], checkedTexts: [] },
  );
});

test("the shortcut stops when the active subframe reports a disabled site", async () => {
  assert.deepEqual(
    await runShortcut({
      tabId: 113,
      disabledSites: [],
      reply: (message, frameId) =>
        message.type === "lexicon:get-text" && frameId === 2
          ? { ok: false, error: "site-disabled" }
          : textFromEveryFrame(message, frameId),
    }),
    { read: [2], highlighted: [], checkedTexts: [] },
  );
});

test("the shortcut does not fall back to a disabled top frame", async () => {
  assert.deepEqual(
    await runShortcut({
      tabId: 114,
      disabledSites: ["top.test"],
      reply: (message, frameId) => {
        if (message.type === "lexicon:get-text" && frameId === 2) {
          throw new Error("no receiver");
        }
        return textFromEveryFrame(message, frameId);
      },
    }),
    { read: [2], highlighted: [], checkedTexts: [] },
  );
});

test("the shortcut highlights the frame that supplied the text", async () => {
  assert.deepEqual(
    await runShortcut({
      tabId: 115,
      disabledSites: [],
      reply: (message, frameId) =>
        message.type === "lexicon:get-text" && frameId === 2
          ? { ok: false, error: "no-editable-field" }
          : textFromEveryFrame(message, frameId),
    }),
    { read: [2, 0], highlighted: [0], checkedTexts: ["Text from frame 0."] },
  );
});

const MAX_TEXT_CHARS = 50_000;
const SECRET_TEXT = "secret-draft-marker";
const oversizedText = () => SECRET_TEXT.padEnd(MAX_TEXT_CHARS + 1, "x");

// Answers every sidecar route and records the requests.
async function withSidecar(run, { onCheck, checkMatches = [] } = {}) {
  const previousFetch = globalThis.fetch;
  const requests = [];
  storedSettings = { ...guardSettings(), userDictionary: [], dictionaryMigrated: true };
  await resetLanguageCache();
  globalThis.fetch = async (url, options = {}) => {
    const path = new URL(url).pathname;
    const requestBody = options.body ? JSON.parse(options.body) : null;
    requests.push({ path, body: requestBody });
    if (path === "/grammar/check") await onCheck?.(requestBody.text);
    const body = {
      "/extension/ping": { ok: true, app: "lexicon" },
      "/dictionary": { ok: true, words: [], revision: 1 },
      "/ai/status": languageStatusPayload("en-US"),
      "/ai/status/lite": languageStatusPayload("en-US"),
      "/grammar/check": { matches: checkMatches },
      "/transform": { text: "[]" },
    }[path];
    if (!body) throw new Error(`unexpected request: ${url}`);
    return { ok: true, async json() { return body; } };
  };
  try {
    return { result: await run(requests), requests };
  } finally {
    globalThis.fetch = previousFetch;
    await resetLanguageCache();
    await messageHandler({ type: "lexicon:get-ai-status" }, POPUP_SENDER);
  }
}

const TEXT_LIMIT_REQUESTS = [
  [
    { type: "lexicon:check-text" },
    { ok: false, error: "text-too-long", matches: [] },
    "/grammar/check",
  ],
  [
    { type: "lexicon:transform-text", tool: "Professional" },
    { ok: false, error: "Please select a shorter passage." },
    "/transform",
  ],
  [
    // The sidecar gets no request, so the handler stops before it splits the text.
    { type: "lexicon:deep-proofread" },
    { ok: false, error: "text-too-long", matches: [] },
    "/transform",
  ],
];

for (const [message, rejection, path] of TEXT_LIMIT_REQUESTS) {
  test(`${message.type} rejects text over the limit before any sidecar call`, async () => {
    const { result, requests } = await withSidecar(() =>
      messageHandler(
        { ...message, text: oversizedText() },
        frameSender(120, 0, "https://top.test/"),
      ),
    );
    assert.deepEqual(result, rejection);
    assert.deepEqual(requests, []);
  });

  test(`${message.type} accepts text at the limit`, async () => {
    const { result, requests } = await withSidecar(() =>
      messageHandler(
        { ...message, text: "a".repeat(MAX_TEXT_CHARS) },
        frameSender(120, 0, "https://top.test/"),
      ),
    );
    assert.equal(result.ok, true);
    assert.ok(requests.some((request) => request.path === path));
  });
}

test("the shortcut stops at text over the limit before any sidecar call", async () => {
  const { requests } = await withSidecar(() =>
    withTab(
      { id: 121, url: "https://top.test/" },
      (message) =>
        message.type === "lexicon:get-text"
          ? { ok: true, text: oversizedText() }
          : { ok: true },
      () => commandHandler("lexicon-proofread"),
    ),
  );
  assert.deepEqual(requests, []);
  assert.deepEqual(
    sentMessages.map(({ message }) => message.type),
    ["lexicon:get-text"],
  );
});

test("the shortcut still stops when proofreading is paused", async () => {
  const { requests } = await withSidecar(() => {
    storedSettings = { ...storedSettings, paused: true };
    return withTab(
      { id: 122, url: "https://top.test/" },
      () => ({ ok: true, text: "Hello." }),
      () => commandHandler("lexicon-proofread"),
    );
  });
  assert.ok(!requests.some((request) => request.path === "/grammar/check"));
  assert.ok(!sentMessages.some(({ message }) => message.type === "lexicon:get-text"));
});

test("the shortcut checks and highlights a short single-line input below 10 chars", async () => {
  const typo = {
    offset: 0,
    length: 6,
    message: "Possible spelling mistake found.",
    replacements: ["error"],
    category: "TYPOS",
    token: "errror",
  };
  const { requests } = await withSidecar(
    () =>
      withTab(
        { id: 123, url: "https://top.test/" },
        (message) =>
          message.type === "lexicon:get-text"
            ? { ok: true, kind: "input", text: "errror" }
            : { ok: true },
        () => commandHandler("lexicon-proofread"),
      ),
    { checkMatches: [typo] },
  );
  const checkReq = requests.find((request) => request.path === "/grammar/check");
  assert.equal(checkReq?.body?.text, "errror");
  assert.deepEqual(
    sentMessages
      .map(({ message }) => message.type)
      .filter((type) => type === "lexicon:get-text" || type === "lexicon:highlight"),
    ["lexicon:get-text", "lexicon:highlight"],
  );
  const highlight = sentMessages.find(({ message }) => message.type === "lexicon:highlight");
  assert.equal(highlight.message.matches.length, 1);
  assert.equal(highlight.message.matches[0].offset, 0);
  assert.equal(highlight.message.matches[0].length, 6);
  assert.deepEqual(highlight.message.matches[0].replacements, ["error"]);
});

test("dictionary words over the sidecar limit are never queued", async () => {
  for (const type of ["lexicon:add-to-dictionary", "lexicon:remove-from-dictionary"]) {
    const { result, requests } = await withSidecar(() =>
      messageHandler({ type, word: "x".repeat(1025) }, POPUP_SENDER),
    );
    assert.deepEqual(result, { ok: false, error: "invalid-dictionary-word" });
    assert.deepEqual(requests, []);
    assert.deepEqual(storedSettings.pendingDictionaryOps ?? [], []);
  }
});

test("a dictionary word at the sidecar limit is accepted", async () => {
  storedSettings = {};
  const word = "x".repeat(1024);
  const result = await messageHandler(
    { type: "lexicon:add-to-dictionary", word },
    POPUP_SENDER,
  );
  assert.equal(result.ok, true);
  assert.deepEqual(storedSettings.userDictionary, [word]);
  storedSettings = {};
});

test("content script, background, and popup use the same text limit", () => {
  const limits = ["content.js", "background.js", "popup.js"].map((name) => {
    const source = readFileSync(new URL(`../shared/${name}`, import.meta.url), "utf-8");
    return source.match(/^\s*const MAX_TEXT_CHARS = ([\d_]+);/m)?.[1];
  });
  assert.deepEqual(limits, ["50_000", "50_000", "50_000"]);
});

const MAX_TAB_CHECKS = 4;
const MAX_QUEUED_TAB_CHECKS = 32;
const TOO_MANY_CHECKS = { ok: false, error: "too-many-checks", matches: [] };
const CHECK_CANCELLED = { ok: false, error: "check-cancelled", matches: [] };
const CHECKED = { ok: true, matches: [] };

async function settleMessages() {
  for (let turn = 0; turn < 50; turn += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

// Holds each grammar check at the sidecar until the test ends it.
async function withHeldChecks(run) {
  const held = [];
  const started = [];
  const checks = {
    started,
    // Every check comes from a different frame.
    send(tabId, count, label = "check") {
      return Array.from({ length: count }, (_, index) =>
        messageHandler(
          { type: "lexicon:check-text", text: `${label} ${index}` },
          frameSender(tabId, index, "https://top.test/"),
        ),
      );
    },
    async finish(count = 1) {
      for (const check of held.splice(0, count)) check.resolve();
      await settleMessages();
    },
    async fail(count = 1) {
      for (const check of held.splice(0, count)) check.reject(new Error("offline"));
      await settleMessages();
    },
    async finishAll() {
      while (held.length > 0) await checks.finish(held.length);
    },
  };
  // A failed assertion must not leave a held request with a live timer.
  const runAndFinish = async () => {
    try {
      await run(checks);
    } finally {
      await checks.finishAll();
    }
  };
  await withSidecar(runAndFinish, {
    onCheck: (text) =>
      new Promise((resolve, reject) => {
        started.push(text);
        held.push({ resolve, reject });
      }),
  });
}

const labels = (count, label = "check", first = 0) =>
  Array.from({ length: count }, (_, index) => `${label} ${first + index}`);

test("one tab runs at most 4 checks across its frames, in order", async () => {
  await withHeldChecks(async (checks) => {
    const responses = checks.send(130, 10);
    await settleMessages();
    assert.deepEqual(checks.started, labels(MAX_TAB_CHECKS));

    await checks.finish();
    assert.deepEqual(checks.started, labels(5));

    await checks.finishAll();
    assert.deepEqual(checks.started, labels(10));
    assert.deepEqual(await Promise.all(responses), Array(10).fill(CHECKED));
  });
});

test("a full tab rejects the next check and still finishes the others", async () => {
  await withHeldChecks(async (checks) => {
    const limit = MAX_TAB_CHECKS + MAX_QUEUED_TAB_CHECKS;
    const responses = checks.send(131, limit + 1);
    await settleMessages();
    assert.deepEqual(checks.started, labels(MAX_TAB_CHECKS));
    assert.deepEqual(await responses.pop(), TOO_MANY_CHECKS);
    assert.equal(
      (
        await messageHandler(
          { type: "lexicon:check-text", text: oversizedText() },
          frameSender(131, 0, "https://top.test/"),
        )
      ).error,
      "text-too-long",
    );

    await checks.finishAll();
    assert.deepEqual(await Promise.all(responses), Array(limit).fill(CHECKED));
    assert.deepEqual(checks.started, labels(limit));
  });
});

test("a full tab does not delay a different tab", async () => {
  await withHeldChecks(async (checks) => {
    const busy = checks.send(132, 6, "busy");
    const other = checks.send(133, 1, "other");
    await settleMessages();
    assert.ok(checks.started.includes("other 0"));
    await checks.finishAll();
    await Promise.all([...busy, ...other]);
  });
});

test("a sidecar error frees the place of a check", async () => {
  await withHeldChecks(async (checks) => {
    const responses = checks.send(134, 8);
    await settleMessages();
    await checks.fail(MAX_TAB_CHECKS);
    assert.deepEqual(checks.started, labels(8));
    await checks.finishAll();
    const results = await Promise.all(responses);
    assert.deepEqual(
      results.map((result) => result.ok),
      [false, false, false, false, true, true, true, true],
    );
  });
});

test("a thrown error frees the place of a check", async () => {
  await withHeldChecks(async (checks) => {
    // The dictionary cooldown reads the clock after the check takes a place.
    const previousNow = Date.now;
    Date.now = () => {
      throw new Error("clock unavailable");
    };
    let failed;
    try {
      failed = await Promise.allSettled(checks.send(135, MAX_TAB_CHECKS, "failed"));
    } finally {
      Date.now = previousNow;
    }
    assert.ok(failed.every(({ status }) => status === "rejected"));
    assert.deepEqual(checks.started, []);
    const responses = checks.send(135, MAX_TAB_CHECKS, "later");
    await settleMessages();
    assert.deepEqual(checks.started, labels(MAX_TAB_CHECKS, "later"));
    await checks.finishAll();
    await Promise.all(responses);
  });
});

test("a queued check uses the settings from the time it starts", async () => {
  await withHeldChecks(async (checks) => {
    const responses = checks.send(136, 5);
    await settleMessages();
    storedSettings = { ...storedSettings, paused: true };
    await checks.finishAll();
    assert.equal((await responses[4]).error, "proofreading-paused");
    assert.deepEqual(checks.started, labels(4));
    await Promise.all(responses);
  });
});

test("the shortcut waits for a place in its tab", async () => {
  await withHeldChecks(async (checks) => {
    const responses = checks.send(137, MAX_TAB_CHECKS);
    await settleMessages();
    await withTab(
      { id: 137, url: "https://top.test/" },
      () => ({ ok: true, text: "From the shortcut." }),
      async () => {
        const command = commandHandler("lexicon-proofread");
        await settleMessages();
        assert.ok(!checks.started.includes("From the shortcut."));
        await checks.finish();
        assert.ok(checks.started.includes("From the shortcut."));
        await checks.finishAll();
        await command;
      },
    );
    assert.equal(sentMessages.at(-1).message.type, "lexicon:highlight");
    await Promise.all(responses);
  });
});

test("closing a tab settles its queued checks", async () => {
  await withHeldChecks(async (checks) => {
    const responses = checks.send(138, 10);
    await settleMessages();
    assert.deepEqual(checks.started, labels(MAX_TAB_CHECKS));

    tabRemovedHandler(138);
    assert.deepEqual(
      await Promise.all(responses.slice(MAX_TAB_CHECKS)),
      Array(6).fill(CHECK_CANCELLED),
    );

    // The checks that already run end without an effect on a new count.
    const later = checks.send(138, 5, "later");
    await settleMessages();
    await checks.finish(MAX_TAB_CHECKS);
    assert.deepEqual(await Promise.all(responses.slice(0, 4)), Array(4).fill(CHECKED));
    assert.deepEqual(checks.started, [...labels(4), ...labels(4, "later")]);

    await checks.finishAll();
    assert.deepEqual(await Promise.all(later), Array(5).fill(CHECKED));
  });
});

test("an extension page without a tabId cannot check text, while one with a valid tabId can", async () => {
  const { result: missing } = await withSidecar(() =>
    messageHandler({ type: "lexicon:check-text", text: "Hello." }, POPUP_SENDER),
  );
  assert.deepEqual(missing, { ok: false, error: "site-disabled", matches: [] });

  const { result: valid } = await withSidecar(() =>
    messageHandler(
      { type: "lexicon:check-text", tabId: 7, frameId: 0, text: "Hello." },
      POPUP_SENDER,
    ),
  );
  assert.deepEqual(valid, CHECKED);
});

test("open-ai-settings rejects untrusted senders and extension pages in tabs", async () => {
  const previousFetch = globalThis.fetch;
  let fetchCalled = false;
  globalThis.fetch = async () => {
    fetchCalled = true;
    throw new Error("must not call backend for disallowed sender");
  };
  const disallowedSenders = [
    ...Object.values(UNTRUSTED_SENDERS),
    {
      id: "test-extension",
      tab: { id: 9, url: POPUP_URL },
      frameId: 0,
      url: POPUP_URL,
    },
  ];
  try {
    for (const sender of disallowedSenders) {
      const response = await messageHandler(
        { type: "lexicon:open-ai-settings" },
        sender,
      );
      assert.deepEqual(response, { ok: false, error: "forbidden" });
    }
    assert.equal(fetchCalled, false);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("open-ai-settings maps daemon availability and error statuses", async () => {
  const previousFetch = globalThis.fetch;
  const makeResponse = (body, ok = true, status = 200) => ({
    ok,
    status,
    async json() {
      return body;
    },
  });
  let handler;
  globalThis.fetch = async (url, options = {}) => {
    const path = new URL(url).pathname;
    if (path === "/extension/ping") {
      return makeResponse({ ok: true, app: "lexicon" });
    }
    if (path === "/auth/handshake") {
      return makeResponse({ ok: true, token: "ext-token" });
    }
    return handler(path, options);
  };
  try {
    handler = (path, options) => {
      assert.equal(path, "/extension/open-ai-settings");
      assert.equal(options.method, "POST");
      return makeResponse({ ok: true, queued: true, desktop_available: true });
    };
    assert.deepEqual(
      await messageHandler({ type: "lexicon:open-ai-settings" }, POPUP_SENDER),
      { ok: true, queued: true, desktopAvailable: true },
    );

    handler = () =>
      makeResponse({ ok: true, queued: false, desktop_available: false });
    assert.deepEqual(
      await messageHandler({ type: "lexicon:open-ai-settings" }, POPUP_SENDER),
      { ok: true, queued: false, desktopAvailable: false },
    );

    handler = () => makeResponse({ detail: "Not Found" }, false, 404);
    assert.deepEqual(
      await messageHandler({ type: "lexicon:open-ai-settings" }, POPUP_SENDER),
      { ok: false, error: "unsupported" },
    );

    handler = () => makeResponse({ detail: "Method Not Allowed" }, false, 405);
    assert.deepEqual(
      await messageHandler({ type: "lexicon:open-ai-settings" }, POPUP_SENDER),
      { ok: false, error: "unsupported" },
    );

    handler = () =>
      makeResponse({ ok: false, error: "rate_limited" }, false, 429);
    assert.deepEqual(
      await messageHandler({ type: "lexicon:open-ai-settings" }, POPUP_SENDER),
      { ok: false, error: "rate_limited" },
    );

    globalThis.fetch = async () => {
      throw new Error("offline");
    };
    assert.deepEqual(
      await messageHandler({ type: "lexicon:open-ai-settings" }, POPUP_SENDER),
      { ok: false, error: "backend_unreachable" },
    );
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("storage read errors fail closed on reads and never overwrite settings on writes", async () => {
  const previousGet = globalThis.browser.storage.local.get;
  const previousSet = globalThis.browser.storage.local.set;
  const previousFetch = globalThis.fetch;
  let setCalls = 0;
  let fetchCalls = 0;
  globalThis.browser.storage.local.get = async () => {
    throw new Error("storage unavailable");
  };
  globalThis.browser.storage.local.set = async () => {
    setCalls += 1;
  };
  globalThis.fetch = async () => {
    fetchCalls += 1;
    throw new Error("must not call backend");
  };
  try {
    const readRes = await messageHandler(
      { type: "lexicon:get-settings", site: "example.test" },
      POPUP_SENDER,
    );
    assert.equal(readRes.paused, true);
    assert.equal(readRes.siteDisabled, true);

    const checkRes = await messageHandler(
      { type: "lexicon:check-text", text: "Hello world." },
      frameSender(201, 0, "https://example.test/"),
    );
    assert.equal(checkRes.ok, false);
    assert.equal(checkRes.error, "site-disabled");

    const trRes = await messageHandler(
      { type: "lexicon:transform-text", tool: "Professional", text: "Hello." },
      frameSender(201, 0, "https://example.test/"),
    );
    assert.equal(trRes.ok, false);
    assert.equal(trRes.error, "site-disabled");

    const deepRes = await messageHandler(
      { type: "lexicon:deep-proofread", text: "Hello." },
      frameSender(201, 0, "https://example.test/"),
    );
    assert.equal(deepRes.ok, false);
    assert.equal(deepRes.error, "site-disabled");

    const cmdRes = await withTab(
      { id: 201, url: "https://example.test/" },
      () => ({ ok: true }),
      () =>
        messageHandler(
          {
            type: "lexicon:content-command",
            tabId: 201,
            frameId: 0,
            message: { type: "lexicon:get-text" },
          },
          POPUP_SENDER,
        ),
    );
    assert.equal(cmdRes.ok, false);

    assert.equal(
      (await messageHandler({ type: "lexicon:set-paused", paused: false }, POPUP_SENDER)).ok,
      false,
    );
    assert.equal(
      (await messageHandler({ type: "lexicon:set-site-disabled", site: "example.test", disabled: true }, POPUP_SENDER)).ok,
      false,
    );
    assert.equal(
      (await messageHandler({ type: "lexicon:add-to-dictionary", word: "Safe" }, POPUP_SENDER)).ok,
      false,
    );
    assert.equal(setCalls, 0);
    assert.equal(fetchCalls, 0);
  } finally {
    globalThis.browser.storage.local.get = previousGet;
    globalThis.browser.storage.local.set = previousSet;
    globalThis.fetch = previousFetch;
  }
});

test("popup check-text and transform-text resolve site from tabId and frameId", async () => {
  await messageHandler(
    { type: "lexicon:frame-ready" },
    frameSender(301, 0, "https://blocked.test/"),
  );
  await messageHandler(
    { type: "lexicon:frame-ready" },
    frameSender(301, 2, "https://allowed.test/"),
  );
  const { result: blockedCheck, requests: blockedReqs } = await withSidecar(() => {
    storedSettings = { ...storedSettings, disabledSites: ["blocked.test"] };
    return withTab(
      { id: 301, url: "https://blocked.test/" },
      () => ({ ok: true }),
      () =>
        messageHandler(
          {
            type: "lexicon:check-text",
            tabId: 301,
            frameId: 0,
            site: "allowed.test",
            text: "Hello.",
          },
          POPUP_SENDER,
        ),
    );
  });
  assert.deepEqual(blockedCheck, { ok: false, error: "site-disabled", matches: [] });
  assert.deepEqual(blockedReqs, []);

  const { result: allowedCheck, requests: allowedReqs } = await withSidecar(() => {
    storedSettings = { ...storedSettings, disabledSites: ["blocked.test"] };
    return withTab(
      { id: 301, url: "https://blocked.test/" },
      () => ({ ok: true }),
      () =>
        messageHandler(
          {
            type: "lexicon:check-text",
            tabId: 301,
            frameId: 2,
            text: "Hello.",
          },
          POPUP_SENDER,
        ),
    );
  });
  assert.equal(allowedCheck.ok, true);
  assert.ok(allowedReqs.some((r) => r.path === "/grammar/check"));

  const { result: blockedTransform, requests: blockedTrReqs } = await withSidecar(() => {
    storedSettings = { ...storedSettings, disabledSites: ["blocked.test"] };
    return withTab(
      { id: 301, url: "https://blocked.test/" },
      () => ({ ok: true }),
      () =>
        messageHandler(
          {
            type: "lexicon:transform-text",
            tabId: 301,
            frameId: 0,
            site: "allowed.test",
            tool: "Professional",
            text: "Hello.",
          },
          POPUP_SENDER,
        ),
    );
  });
  assert.deepEqual(blockedTransform, { ok: false, error: "site-disabled" });
  assert.deepEqual(blockedTrReqs, []);

  const { result: missingTabCheck } = await withSidecar(() =>
    messageHandler(
      { type: "lexicon:check-text", text: "Hello." },
      POPUP_SENDER,
    ),
  );
  assert.deepEqual(missingTabCheck, { ok: false, error: "site-disabled", matches: [] });

  const { result: blockedCmd } = await withSidecar(() => {
    storedSettings = { ...storedSettings, disabledSites: ["blocked.test"] };
    return withTab(
      { id: 301, url: "https://blocked.test/" },
      () => ({ ok: true, fields: [{ id: "f1" }] }),
      () =>
        messageHandler(
          {
            type: "lexicon:content-command",
            tabId: 301,
            message: { type: "lexicon:list-fields" },
          },
          POPUP_SENDER,
        ),
    );
  });
  assert.equal(blockedCmd.ok, true);
  assert.equal(blockedCmd.frameId, 2);
  assert.ok(sentMessages.every(({ options }) => options.frameId !== 0));
});

test("popup get-settings resolves recorded top-frame site from tabId when site is empty", async () => {
  storedSettings = { ...guardSettings(), disabledSites: [] };
  await messageHandler(
    { type: "lexicon:frame-ready" },
    frameSender(401, 0, "https://recorded.test/page"),
  );
  const res = await withTab(
    { id: 401, url: "" },
    () => ({ ok: true }),
    () =>
      messageHandler(
        { type: "lexicon:get-settings", site: "", tabId: 401 },
        POPUP_SENDER,
      ),
  );
  assert.equal(res.site, "recorded.test");
  assert.equal(res.siteDisabled, false);

  const unknown = await withTab(
    { id: 402, url: "" },
    () => ({ ok: true }),
    () =>
      messageHandler(
        { type: "lexicon:get-settings", site: "", tabId: 402 },
        POPUP_SENDER,
      ),
  );
  assert.equal(unknown.site, "");
  assert.equal(unknown.siteDisabled, true);

  const tabSender = {
    id: "test-extension",
    tab: { id: 9, url: POPUP_URL },
    frameId: 0,
    url: POPUP_URL,
  };
  const fromTabExtensionPage = await withTab(
    { id: 401, url: "" },
    () => ({ ok: true }),
    () =>
      messageHandler(
        { type: "lexicon:get-settings", site: "", tabId: 401 },
        tabSender,
      ),
  );
  assert.equal(fromTabExtensionPage.site, "");
  assert.equal(fromTabExtensionPage.siteDisabled, true);
});

test("siteForFrame ignores stale recorded site on non-http tab URLs", async () => {
  storedSettings = { ...guardSettings(), disabledSites: [] };
  await messageHandler(
    { type: "lexicon:frame-ready" },
    frameSender(403, 0, "https://enabled.test/page"),
  );
  const res = await withTab(
    { id: 403, url: "chrome://extensions/" },
    () => ({ ok: true }),
    () =>
      messageHandler(
        { type: "lexicon:get-settings", site: "", tabId: 403 },
        POPUP_SENDER,
      ),
  );
  assert.equal(res.site, "");
  assert.equal(res.siteDisabled, true);

  const cmd = await withTab(
    { id: 403, url: "chrome://extensions/" },
    () => ({ ok: true }),
    () =>
      messageHandler(
        {
          type: "lexicon:content-command",
          tabId: 403,
          frameId: 0,
          message: { type: "lexicon:get-text" },
        },
        POPUP_SENDER,
      ),
  );
  assert.deepEqual(cmd, { ok: false, error: "site-disabled" });
});

test("tabs.onUpdated clears recorded frame sites on loading and cross-site url changes but preserves same-site updates", async () => {
  assert.equal(typeof tabUpdatedHandler, "function");
  storedSettings = { ...guardSettings(), disabledSites: [] };

  // Record top frame on https://spa.test/a and verify lookup succeeds when tab.url is absent.
  await messageHandler(
    { type: "lexicon:frame-ready" },
    frameSender(404, 0, "https://spa.test/a"),
  );
  const sameSiteBefore = await withTab(
    { id: 404, url: "" },
    () => ({ ok: true }),
    () =>
      messageHandler(
        { type: "lexicon:get-settings", site: "", tabId: 404 },
        POPUP_SENDER,
      ),
  );
  assert.equal(sameSiteBefore.site, "spa.test");
  assert.equal(sameSiteBefore.siteDisabled, false);

  // Same-origin SPA navigation preserves the recorded site.
  tabUpdatedHandler(404, { url: "https://spa.test/b" });
  const sameSiteAfter = await withTab(
    { id: 404, url: "" },
    () => ({ ok: true }),
    () =>
      messageHandler(
        { type: "lexicon:get-settings", site: "", tabId: 404 },
        POPUP_SENDER,
      ),
  );
  assert.equal(sameSiteAfter.site, "spa.test");
  assert.equal(sameSiteAfter.siteDisabled, false);

  // Cross-site url change clears the recorded site.
  tabUpdatedHandler(404, { url: "https://other.test/" });
  const afterCrossSite = await withTab(
    { id: 404, url: "" },
    () => ({ ok: true }),
    () =>
      messageHandler(
        { type: "lexicon:get-settings", site: "", tabId: 404 },
        POPUP_SENDER,
      ),
  );
  assert.equal(afterCrossSite.site, "");
  assert.equal(afterCrossSite.siteDisabled, true);

  // Re-record and verify non-http url change clears too.
  await messageHandler(
    { type: "lexicon:frame-ready" },
    frameSender(404, 0, "https://spa.test/c"),
  );
  tabUpdatedHandler(404, { url: "chrome://extensions/" });
  const afterChromeUrl = await withTab(
    { id: 404, url: "" },
    () => ({ ok: true }),
    () =>
      messageHandler(
        { type: "lexicon:get-settings", site: "", tabId: 404 },
        POPUP_SENDER,
      ),
  );
  assert.equal(afterChromeUrl.site, "");
  assert.equal(afterChromeUrl.siteDisabled, true);

  // Re-record (plus active field in subframe) and verify status: "loading" without url clears both.
  await messageHandler(
    { type: "lexicon:frame-ready" },
    frameSender(404, 0, "https://spa.test/d"),
  );
  await messageHandler(
    { type: "lexicon:active-field" },
    frameSender(404, 2, "https://embed.test/"),
  );
  tabUpdatedHandler(404, { status: "loading" });
  const afterLoading = await withTab(
    { id: 404, url: "" },
    () => ({ ok: true }),
    () =>
      messageHandler(
        { type: "lexicon:get-settings", site: "", tabId: 404 },
        POPUP_SENDER,
      ),
  );
  assert.equal(afterLoading.site, "");
  assert.equal(afterLoading.siteDisabled, true);

  const staleActive = await withTab(
    { id: 404, url: "" },
    () => ({ ok: true }),
    () =>
      messageHandler(
        {
          type: "lexicon:content-command",
          tabId: 404,
          message: { type: "lexicon:get-text" },
        },
        POPUP_SENDER,
      ),
  );
  assert.deepEqual(staleActive, { ok: false, error: "site-disabled" });
});

test("saveSettings omits siteDisabled for unknown tab site after SW restart and looks up tabId", async () => {
  const previousQuery = globalThis.browser.tabs.query;
  const previousGet = globalThis.browser.tabs.get;
  sentMessages.length = 0;
  storedSettings = { ...guardSettings(), disabledSites: ["disabled.test"] };
  // Simulate SW restart: no frameSitesByTab entries, tabs.query returns tab without url.
  globalThis.browser.tabs.query = async () => [{ id: 501 }];
  globalThis.browser.tabs.get = async (id) => ({
    id,
    url: id === 502 ? "https://allowed.test/page" : "",
  });
  try {
    await messageHandler({ type: "lexicon:set-paused", paused: false }, POPUP_SENDER);
    const firstBroadcast501 = sentMessages.find(
      ({ tabId, message }) => tabId === 501 && message.type === "lexicon:settings-changed",
    );
    assert.ok(firstBroadcast501);
    assert.equal("siteDisabled" in firstBroadcast501.message.settings, false);

    // Repeat after the first sendToFrame seeds frame 0 with undefined.
    sentMessages.length = 0;
    await messageHandler({ type: "lexicon:set-paused", paused: false }, POPUP_SENDER);
    const secondBroadcast501 = sentMessages.find(
      ({ tabId, message }) => tabId === 501 && message.type === "lexicon:settings-changed",
    );
    assert.ok(secondBroadcast501);
    assert.equal("siteDisabled" in secondBroadcast501.message.settings, false);

    sentMessages.length = 0;
    await messageHandler(
      { type: "lexicon:set-paused", paused: false, tabId: 502 },
      POPUP_SENDER,
    );
    const broadcast502 = sentMessages.find(
      ({ tabId, message }) => tabId === 502 && message.type === "lexicon:settings-changed",
    );
    assert.ok(broadcast502);
    assert.equal(broadcast502.message.settings.siteDisabled, false);
  } finally {
    globalThis.browser.tabs.query = previousQuery;
    globalThis.browser.tabs.get = previousGet;
  }
});

test("opaque-origin subframe fails closed instead of inheriting topSite", async () => {
  storedSettings = { ...guardSettings(), disabledSites: [] };
  await messageHandler(
    { type: "lexicon:frame-ready" },
    frameSender(601, 0, "https://top.test/"),
  );
  await messageHandler(
    { type: "lexicon:frame-ready" },
    frameSender(601, 3, "about:srcdoc", "null"),
  );
  const { result: opaqueCheck, requests: opaqueReqs } = await withSidecar(() =>
    messageHandler(
      { type: "lexicon:check-text", text: "Hello." },
      frameSender(601, 3, "about:srcdoc", "null"),
    ),
  );
  assert.deepEqual(opaqueCheck, { ok: false, error: "site-disabled", matches: [] });
  assert.deepEqual(opaqueReqs, []);

  assert.deepEqual(
    await broadcastDisabledSite({ id: 601, url: "https://top.test/" }, "other.test"),
    {
      0: false,
      3: true,
    },
  );
});

test("sync-dictionary returns settings-unavailable when storage read fails", async () => {
  const previousGet = globalThis.browser.storage.local.get;
  globalThis.browser.storage.local.get = async () => {
    throw new Error("storage unavailable");
  };
  try {
    const res = await messageHandler({ type: "lexicon:sync-dictionary" }, POPUP_SENDER);
    assert.deepEqual(res, { ok: false, error: "settings-unavailable" });
  } finally {
    globalThis.browser.storage.local.get = previousGet;
  }
});

test("content-command stops without falling back to top frame when active subframe reports site-disabled", async () => {
  storedSettings = { ...guardSettings(), disabledSites: [] };
  await messageHandler(
    { type: "lexicon:frame-ready" },
    frameSender(610, 0, "https://top.test/"),
  );
  await messageHandler(
    { type: "lexicon:active-field" },
    frameSender(610, 2, "https://embed.test/"),
  );

  sentMessages.length = 0;
  const result = await withTab(
    { id: 610, url: "https://top.test/" },
    (message, frameId) =>
      frameId === 2
        ? { ok: false, error: "site-disabled" }
        : { ok: true, text: `frame ${frameId}` },
    () =>
      messageHandler(
        {
          type: "lexicon:content-command",
          tabId: 610,
          message: { type: "lexicon:get-text" },
        },
        POPUP_SENDER,
      ),
  );

  assert.deepEqual(result, { ok: false, error: "site-disabled" });
  assert.deepEqual(
    sentMessages.map(({ options }) => options?.frameId),
    [2],
  );
});

test("content-command and shortcut stop without falling back to top frame when active subframe reports settings-not-ready", async () => {
  storedSettings = { ...guardSettings(), disabledSites: [] };
  await messageHandler(
    { type: "lexicon:frame-ready" },
    frameSender(611, 0, "https://top.test/"),
  );
  await messageHandler(
    { type: "lexicon:active-field" },
    frameSender(611, 2, "https://embed.test/"),
  );

  sentMessages.length = 0;
  const cmdResult = await withTab(
    { id: 611, url: "https://top.test/" },
    (message, frameId) =>
      frameId === 2
        ? { ok: false, error: "settings-not-ready" }
        : { ok: true, text: `frame ${frameId}` },
    () =>
      messageHandler(
        {
          type: "lexicon:content-command",
          tabId: 611,
          message: { type: "lexicon:get-text" },
        },
        POPUP_SENDER,
      ),
  );
  assert.deepEqual(cmdResult, { ok: false, error: "settings-not-ready" });
  assert.deepEqual(
    sentMessages.map(({ options }) => options?.frameId),
    [2],
  );

  assert.deepEqual(
    await runShortcut({
      tabId: 612,
      disabledSites: [],
      reply: (message, frameId) =>
        message.type === "lexicon:get-text" && frameId === 2
          ? { ok: false, error: "settings-not-ready" }
          : textFromEveryFrame(message, frameId),
    }),
    { read: [2], highlighted: [], checkedTexts: [] },
  );
});
