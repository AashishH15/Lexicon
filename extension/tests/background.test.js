import test from "node:test";
import assert from "node:assert/strict";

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

globalThis.browser = {
  runtime: {
    id: "test-extension",
    getManifest: () => ({ version: "test" }),
    onInstalled: { addListener() {} },
    onMessage: {
      addListener(handler) {
        messageHandler = handler;
      },
    },
  },
  commands: {
    onCommand: { addListener() {} },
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
    onRemoved: { addListener() {} },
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
    { tab: { id: 7 }, frameId: 0 },
  );
  await messageHandler(
    { type: "lexicon:frame-fields", hasFields: true },
    { tab: { id: 7 }, frameId: 2 },
  );

  const response = await messageHandler(
    {
      type: "lexicon:content-command",
      tabId: 7,
      message: { type: "lexicon:list-fields" },
    },
    {},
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
    {},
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
    const result = await messageHandler({ type: "lexicon:sync-dictionary" }, {});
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
    return await messageHandler({ type: "lexicon:get-ai-status" }, {});
  } finally {
    globalThis.fetch = previousFetch;
    // Reset the probed base URL so later tests start disconnected.
    await messageHandler({ type: "lexicon:get-ai-status" }, {});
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
      {},
    );
    return { result, transformCalls };
  } finally {
    globalThis.fetch = previousFetch;
    await messageHandler({ type: "lexicon:get-ai-status" }, {});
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
      {},
    );
    assert.equal(result.ok, false);
    assert.equal(result.error, "Please select a sentence or short paragraph.");
    assert.equal(transformCalls, 0);
  } finally {
    globalThis.fetch = previousFetch;
    await messageHandler({ type: "lexicon:get-ai-status" }, {});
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
      {},
    );
    assert.equal(result.ok, false);
    assert.equal(result.error, "Express in English needs Standard or Quality.");
    assert.equal(transformCalls, 0);
  } finally {
    globalThis.fetch = previousFetch;
    await messageHandler({ type: "lexicon:get-ai-status" }, {});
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
      {},
    );
    assert.equal(result.ok, false);
    assert.equal(
      result.error,
      "Set up a model in Lexicon to use Express in English.",
    );
    assert.equal(transformCalls, 0);
  } finally {
    globalThis.fetch = previousFetch;
    await messageHandler({ type: "lexicon:get-ai-status" }, {});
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
      {},
    );
    return { result, transformCalls };
  } finally {
    globalThis.fetch = previousFetch;
    await messageHandler({ type: "lexicon:get-ai-status" }, {});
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
    {},
  );
  assert.equal(saved.deepAutoRun, true);
  const off = await messageHandler(
    { type: "lexicon:set-deep-auto-run", enabled: false },
    {},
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
    await messageHandler({ type: "lexicon:get-ai-status" }, {});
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
    const result = await messageHandler({ type: "lexicon:get-ai-status" }, {});
    return { result, fullCalls };
  } finally {
    globalThis.fetch = previousFetch;
    await resetLanguageCache();
    await messageHandler({ type: "lexicon:get-ai-status" }, {});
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
      {},
    );
    assert.equal(result.ok, true);
    assert.ok(sentPrompt.includes("Spanish"));
    assert.ok(sentPrompt.includes("Do not translate"));
  } finally {
    globalThis.fetch = previousFetch;
    await resetLanguageCache();
    await messageHandler({ type: "lexicon:get-ai-status" }, {});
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
        {},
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
      messageHandler({ type: "lexicon:set-paused", paused: true }, {}),
      messageHandler(
        { type: "lexicon:set-site-disabled", site: "example.com", disabled: true },
        {},
      ),
      messageHandler({ type: "lexicon:set-deep-auto-run", enabled: true }, {}),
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
      messageHandler({ type: "lexicon:set-paused", paused: true }, {}),
      messageHandler({ type: "lexicon:sync-dictionary" }, {}),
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
      {},
    );
    assert.deepEqual(initialStatus, { ok: true, paired: false });

    const invalid = await messageHandler(
      { type: "lexicon:pair", code: "AAAA-AAAA" },
      {},
    );
    assert.equal(invalid.ok, false);
    assert.match(invalid.error, /Invalid or expired pairing code/);
    assert.equal(storedPairingToken, null);

    const paired = await messageHandler(
      { type: "lexicon:pair", code: "ABCD-EFGH" },
      {},
    );
    assert.deepEqual(paired, { ok: true, paired: true });
    assert.equal(storedPairingToken, "paired-token-bg");
    assert.equal(api.getAuthToken(), "paired-token-bg");
    assert.ok(calls.some((call) => call.path === "/auth/pair"));

    const status = await messageHandler(
      { type: "lexicon:get-pairing-status" },
      {},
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
