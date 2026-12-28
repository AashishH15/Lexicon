import test from "node:test";
import assert from "node:assert/strict";

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const source = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "..", "shared", "content.js"),
  "utf-8",
);

const plain = (value) => JSON.parse(JSON.stringify(value));

function createHarness(options = {}) {
  let messageHandler = null;
  let renderedMatches = [];
  let renderedOptions = null;
  let transformRequest = null;
  let focusedMatch = null;
  const addedWords = [];
  const documentListeners = new Map();
  const makeField = (value) => ({
    tagName: "TEXTAREA",
    isConnected: true,
    value,
    listeners: new Map(),
    getBoundingClientRect: () => ({
      top: 100,
      bottom: 180,
      left: 50,
      right: 400,
      height: 80,
    }),
    addEventListener(type, handler) {
      this.listeners.set(type, handler);
    },
    removeEventListener(type) {
      this.listeners.delete(type);
    },
  });
  const fields = (options.values ?? [options.value ?? "teh teh"]).map(makeField);
  const field = fields[0];
  const suggestions = {
    fieldInViewport: () => true,
    isSuggestionUiFocus: () => false,
    showField(_field, matches, options) {
      renderedMatches = matches;
      renderedOptions = options;
    },
    hideField() {},
    hideFieldMatchTooltip() {},
    showFieldMatchTooltip() {},
  };
  let timerId = 0;
  let replacedOnce = false;
  let deepRequest = null;
  let deepRequestCount = 0;
  const checkRequests = [];
  const sandbox = {
    URL,
    document: {
      documentElement: {},
      contains: (node) => fields.includes(node) && node.isConnected,
      addEventListener(type, handler) {
        documentListeners.set(type, handler);
      },
    },
    window: {
      innerWidth: 1000,
      innerHeight: 800,
      addEventListener() {},
      removeEventListener() {},
    },
    location: { hostname: "example.test" },
    setTimeout(callback, delay) {
      const id = ++timerId;
      if (options.timers) {
        options.timers.push(callback);
        return id;
      }
      if (delay === 0 || options.fireTimers) callback();
      return id;
    },
    clearTimeout() {},
    browser: {
      runtime: {
        sendMessage: (message) => {
          if (
            options.throwOnNotification &&
            [
              "lexicon:active-field",
              "lexicon:frame-fields",
              "lexicon:frame-ready",
            ].includes(message.type)
          ) {
            throw new Error("Extension context invalidated.");
          }
          if (message.type === "lexicon:get-settings") {
            return {
              paused: false,
              disabledSites: [],
              userDictionary: [],
              ...(options.settings || {}),
            };
          }
          if (message.type === "lexicon:add-to-dictionary") {
            addedWords.push(message.word);
            return { ok: true, word: message.word };
          }
          if (message.type === "lexicon:transform-text") {
            transformRequest = message;
            if (
              options.transformResult &&
              typeof options.transformResult === "object"
            ) {
              return { ok: true, ...options.transformResult };
            }
            return {
              ok: true,
              text: options.transformResult || "THE",
            };
          }
          if (message.type === "lexicon:check-text") {
            checkRequests.push(message);
            return { ok: true, matches: [] };
          }
          if (message.type === "lexicon:deep-proofread") {
            deepRequest = message;
            deepRequestCount += 1;
            if (options.deepResult !== undefined) return options.deepResult;
            return { ok: true, matches: options.deepMatches || [] };
          }
          return { ok: true };
        },
        onMessage: {
          addListener(handler) {
            messageHandler = handler;
          },
        },
      },
    },
    __lexiconEditable: {
      MAX_FIELDS: 50,
      detectEditableFields: () => fields.filter((item) => item.isConnected),
      detectEditableField: () => field,
      isVisible: () => true,
      extractEditableText: (target) => {
        // Gmail-like editors restructure blocks on edit. Model that by
        // reporting a trailing break once a replace has landed.
        let text = target.value;
        if (options.trailingBreak && replacedOnce) text += "\n";
        return { kind: "textarea", text, segments: null };
      },
      normalizeText: (text) => String(text).replace(/\r\n?/g, "\n"),
      getSelection: () => options.selection || null,
      isNotionEditor: () => false,
      isYoutubeEditor: () => false,
      isFrameworkEditor: () => false,
      replaceEditableRange: (target, _kind, start, end, text) => {
        target.value =
          target.value.slice(0, start) + text + target.value.slice(end);
        replacedOnce = true;
        return true;
      },
      replaceEditableText: (target, _kind, text) => {
        target.value = text;
        replacedOnce = true;
        return true;
      },
      editableFromNode: (node) =>
        node?.tagName ? (node.readOnly ? null : node) : field,
    },
    __lexiconSquiggle: {
      applyFieldSquiggles() {},
      clearFieldSquiggles() {},
      scrollToMatch(target, index, options) {
        focusedMatch = { target, index, options };
        return true;
      },
    },
    __lexiconSuggestions: suggestions,
    ...options.globals,
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox);
  return {
    field,
    fields,
    documentListeners,
    addedWords,
    checkRequests,
    get renderedMatches() {
      return renderedMatches;
    },
    get renderedOptions() {
      return renderedOptions;
    },
    get messageHandler() {
      return messageHandler;
    },
    get transformRequest() {
      return transformRequest;
    },
    get deepRequest() {
      return deepRequest;
    },
    get deepRequestCount() {
      return deepRequestCount;
    },
    get focusedMatch() {
      return focusedMatch;
    },
  };
}

test("adding a dictionary word removes every matching visible squiggle", async () => {
  const harness = createHarness();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(typeof harness.messageHandler, "function");

  const first = {
    offset: 0,
    length: 3,
    message: "Possible typo",
    replacements: ["the"],
  };
  const second = {
    offset: 4,
    length: 3,
    message: "Possible typo",
    replacements: ["the"],
  };
  const response = await harness.messageHandler({
    type: "lexicon:highlight",
    matches: [first, second],
  });

  assert.equal(response.ok, true);
  assert.equal(response.count, 2);
  assert.equal(typeof harness.renderedOptions.onAddToDictionary, "function");

  const added = await harness.renderedOptions.onAddToDictionary(first);

  assert.equal(added, true);
  assert.deepEqual(harness.addedWords, ["teh"]);
  assert.equal(harness.renderedMatches.length, 0);
});

test("canonical dictionary broadcasts remove matching field highlights", async () => {
  const harness = createHarness();
  await new Promise((resolve) => setImmediate(resolve));

  await harness.messageHandler({
    type: "lexicon:highlight",
    matches: [
      {
        offset: 0,
        length: 3,
        message: "Possible typo",
        replacements: ["the"],
      },
    ],
  });
  assert.equal(harness.renderedMatches.length, 1);

  const response = harness.messageHandler({
    type: "lexicon:settings-changed",
    settings: {
      paused: false,
      disabledSites: [],
      userDictionary: ["teh"],
    },
  });

  assert.equal(response.ok, true);
  assert.equal(harness.renderedMatches.length, 0);
});

test("error navigation delegates to the matching squiggle", async () => {
  const harness = createHarness();
  await new Promise((resolve) => setImmediate(resolve));

  await harness.messageHandler({
    type: "lexicon:highlight",
    matches: [
      {
        offset: 0,
        length: 3,
        message: "Possible typo",
        replacements: ["the"],
      },
      {
        offset: 4,
        length: 3,
        message: "Another typo",
        replacements: ["the"],
      },
    ],
  });

  harness.renderedOptions.onFocusMatch(1);
  assert.equal(harness.focusedMatch.target, harness.field);
  assert.equal(harness.focusedMatch.index, 1);
  assert.equal(harness.focusedMatch.options.flash, true);
});

test("AI transforms only the selected text and preserves the rest of the field", async () => {
  const harness = createHarness({
    selection: { start: 4, end: 7, text: "teh" },
    transformResult: "the",
  });
  await new Promise((resolve) => setImmediate(resolve));

  await harness.messageHandler({
    type: "lexicon:highlight",
    matches: [],
  });
  assert.equal(typeof harness.renderedOptions.onTransform, "function");

  const result = await harness.renderedOptions.onTransform("Friendly");
  assert.equal(harness.transformRequest.text, "teh");
  assert.deepEqual(plain(result.selection), { start: 4, end: 7 });
  assert.equal(result.sourceText, "teh teh");

  const applied = await harness.renderedOptions.onApplyTransform(
    result.text,
    result.sourceText,
    result.selection,
    result.selectedText,
  );
  assert.deepEqual(plain(applied), { ok: true });
  assert.equal(harness.field.value, "teh the");
});

test("AI replace succeeds when the editor normalizes nearby breaks", async () => {
  const harness = createHarness({
    selection: { start: 4, end: 7, text: "teh" },
    transformResult: "the",
    trailingBreak: true,
  });
  await new Promise((resolve) => setImmediate(resolve));

  await harness.messageHandler({
    type: "lexicon:highlight",
    matches: [],
  });

  const result = await harness.renderedOptions.onTransform("Friendly");
  const applied = await harness.renderedOptions.onApplyTransform(
    result.text,
    result.sourceText,
    result.selection,
    result.selectedText,
  );
  assert.deepEqual(plain(applied), { ok: true });
  assert.equal(harness.field.value, "teh the");
});

test("AI express passes tones through for the tone picker", async () => {
  const tones = {
    professional: "Professional text.",
    casual: "Casual text.",
    friendly: "Friendly text.",
    formal: "Formal text.",
    concise: "Concise text.",
  };
  const harness = createHarness({
    selection: { start: 4, end: 7, text: "teh" },
    transformResult: {
      express: true,
      detectedLanguage: "Spanish",
      tones,
    },
  });
  await new Promise((resolve) => setImmediate(resolve));

  await harness.messageHandler({
    type: "lexicon:highlight",
    matches: [],
  });

  const result = await harness.renderedOptions.onTransform(
    "Express in English",
  );
  assert.equal(harness.transformRequest.tool, "Express in English");
  assert.equal(result.express, true);
  assert.equal(result.detectedLanguage, "Spanish");
  assert.deepEqual(result.tones, tones);
  assert.deepEqual(plain(result.selection), { start: 4, end: 7 });
});

test("ignores synchronous runtime errors from an invalidated extension context", () => {
  assert.doesNotThrow(() => createHarness({ throwOnNotification: true }));
});

const typoMatch = () => ({
  offset: 0,
  length: 3,
  message: "Possible typo",
  replacements: ["the"],
});

async function flushDeep() {
  for (let i = 0; i < 5; i++) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

test("empty result after an apply invites a deeper check", async () => {
  const harness = createHarness();
  await new Promise((resolve) => setImmediate(resolve));

  await harness.messageHandler({ type: "lexicon:highlight", matches: [typoMatch()] });
  harness.renderedOptions.onApply(0);
  assert.equal(harness.renderedOptions.deepOffer, "invite");
  assert.equal(typeof harness.renderedOptions.onDeepProofread, "function");

  // The invite survives the post-apply verification recheck instead of
  // vanishing a second later.
  await harness.messageHandler({ type: "lexicon:highlight", matches: [] });
  assert.equal(harness.renderedOptions.deepOffer, "invite");
  assert.equal(harness.deepRequest, null);

  // Fresh grammar work supersedes the invite, but every All clear
  // offers the deeper check again.
  await harness.messageHandler({ type: "lexicon:highlight", matches: [typoMatch()] });
  assert.equal(harness.renderedOptions.deepOffer, "none");
  await harness.messageHandler({ type: "lexicon:highlight", matches: [] });
  assert.equal(harness.renderedOptions.deepOffer, "invite");
});

test("auto-runs deep after an apply when the toggle is on", async () => {
  const deep = {
    offset: 0,
    length: 3,
    message: "Deep proofread suggestion.",
    replacements: ["THE"],
    deep: true,
  };
  const harness = createHarness({
    settings: { deepAutoRun: true },
    deepMatches: [deep],
  });
  await new Promise((resolve) => setImmediate(resolve));

  await harness.messageHandler({ type: "lexicon:highlight", matches: [typoMatch()] });
  harness.renderedOptions.onApply(0);
  await harness.messageHandler({ type: "lexicon:highlight", matches: [] });
  await flushDeep();

  assert.ok(harness.deepRequest);
  assert.equal(harness.deepRequest.type, "lexicon:deep-proofread");
  assert.equal(harness.deepRequest.text, "the teh");
  assert.equal(harness.renderedMatches.length, 1);
  assert.equal(harness.renderedMatches[0].deep, true);

  // A later empty check does not fire a second deep run.
  await harness.messageHandler({ type: "lexicon:highlight", matches: [] });
  await flushDeep();
  assert.equal(harness.deepRequestCount, 1);
});

test("dismiss-only emptying invites but never auto-runs", async () => {
  const harness = createHarness({ settings: { deepAutoRun: true } });
  await new Promise((resolve) => setImmediate(resolve));

  await harness.messageHandler({ type: "lexicon:highlight", matches: [typoMatch()] });
  harness.renderedOptions.onDismiss(0);
  assert.equal(harness.renderedOptions.deepOffer, "invite");

  // The invite survives later empty rechecks without ever auto-running.
  await harness.messageHandler({ type: "lexicon:highlight", matches: [] });
  await flushDeep();
  assert.equal(harness.renderedOptions.deepOffer, "invite");
  assert.equal(harness.deepRequest, null);
});

test("quiet field with no activity still offers a deeper check", async () => {
  const harness = createHarness({ settings: { deepAutoRun: true } });
  await new Promise((resolve) => setImmediate(resolve));

  await harness.messageHandler({ type: "lexicon:highlight", matches: [] });
  await flushDeep();

  assert.equal(harness.renderedOptions.deepOffer, "invite");
  assert.equal(harness.deepRequest, null);
});

test("deep suggestion activity never auto-runs", async () => {
  const deep = {
    offset: 0,
    length: 3,
    message: "Deep proofread suggestion.",
    replacements: ["THE"],
    deep: true,
  };
  const harness = createHarness({
    settings: { deepAutoRun: true },
    deepMatches: [],
  });
  await new Promise((resolve) => setImmediate(resolve));

  await harness.messageHandler({ type: "lexicon:highlight", matches: [deep] });
  harness.renderedOptions.onApply(0);
  await harness.messageHandler({ type: "lexicon:highlight", matches: [] });
  await flushDeep();

  assert.equal(harness.renderedOptions.deepOffer, "invite");
  assert.equal(harness.deepRequest, null);
});

test("a deep run that finds nothing leaves a visible note", async () => {
  const harness = createHarness({
    settings: { deepAutoRun: true },
    deepMatches: [],
  });
  await new Promise((resolve) => setImmediate(resolve));

  await harness.messageHandler({ type: "lexicon:highlight", matches: [typoMatch()] });
  harness.renderedOptions.onApply(0);
  await harness.messageHandler({ type: "lexicon:highlight", matches: [] });
  await flushDeep();

  assert.equal(harness.deepRequestCount, 1);
  assert.equal(harness.renderedOptions.deepEmptyNote, true);
  assert.equal(harness.renderedOptions.deepOffer, "none");
});

test("a stopped backend names itself with a working retry", async () => {
  const harness = createHarness({
    settings: { deepAutoRun: true },
    deepResult: { ok: false, error: "backend_unreachable" },
  });
  await new Promise((resolve) => setImmediate(resolve));

  await harness.messageHandler({ type: "lexicon:highlight", matches: [typoMatch()] });
  harness.renderedOptions.onApply(0);
  await harness.messageHandler({ type: "lexicon:highlight", matches: [] });
  await flushDeep();

  assert.equal(harness.deepRequestCount, 1);
  assert.ok(String(harness.renderedOptions.deepError).includes("stopped responding"));
  assert.equal(typeof harness.renderedOptions.onDeepProofread, "function");

  harness.renderedOptions.onDeepProofread();
  await flushDeep();
  assert.equal(harness.deepRequestCount, 2);
});

test("a missing model points at engine setup", async () => {
  const harness = createHarness({
    settings: { deepAutoRun: true },
    deepResult: { ok: false, error: "ai-not-configured" },
  });
  await new Promise((resolve) => setImmediate(resolve));

  await harness.messageHandler({ type: "lexicon:highlight", matches: [typoMatch()] });
  harness.renderedOptions.onApply(0);
  await harness.messageHandler({ type: "lexicon:highlight", matches: [] });
  await flushDeep();

  assert.ok(String(harness.renderedOptions.deepError).includes("No AI model is ready"));
});

test("grammar matches carry their original text for diff rows", async () => {
  const harness = createHarness();
  await new Promise((resolve) => setImmediate(resolve));

  await harness.messageHandler({ type: "lexicon:highlight", matches: [typoMatch()] });

  assert.equal(harness.renderedMatches.length, 1);
  assert.equal(harness.renderedMatches[0].original, "teh");
});

test("Summary replaces selected text in field", async () => {
  const harness = createHarness({
    selection: { start: 0, end: 7, text: "teh teh" },
    transformResult: "Brief summary.",
  });
  await new Promise((resolve) => setImmediate(resolve));

  await harness.messageHandler({
    type: "lexicon:highlight",
    matches: [],
  });

  const result = await harness.renderedOptions.onTransform("Summary");
  assert.equal(result.tool, "Summary");

  const applied = await harness.renderedOptions.onApplyTransform(
    result.text,
    result.sourceText,
    result.selection,
    result.selectedText,
    result.tool,
  );
  assert.deepEqual(plain(applied), { ok: true });
  assert.equal(harness.field.value, "Brief summary.");
});

const MAX_TEXT_CHARS = 50_000;
const SECRET_TEXT = "secret-draft-marker";
const oversizedText = () => SECRET_TEXT.padEnd(MAX_TEXT_CHARS + 1, "x");

test("a field over the text limit shows an error and sends no check", async () => {
  const harness = createHarness({ value: oversizedText(), fireTimers: true });
  await flushDeep();

  assert.deepEqual(harness.checkRequests, []);
  assert.equal(harness.renderedOptions.error, "text-too-long");
  assert.ok(!JSON.stringify(harness.renderedOptions).includes(SECRET_TEXT));
});

test("typing past the text limit shows an error and sends no further check", async () => {
  const harness = createHarness({ fireTimers: true });
  await flushDeep();
  assert.equal(harness.checkRequests.length, 1);

  harness.field.value = oversizedText();
  harness.field.listeners.get("input")();
  await flushDeep();

  assert.equal(harness.checkRequests.length, 1);
  assert.equal(harness.renderedOptions.error, "text-too-long");
});

test("a field at the text limit is checked", async () => {
  const value = "a".repeat(MAX_TEXT_CHARS);
  const harness = createHarness({ value, fireTimers: true });
  await flushDeep();

  assert.equal(harness.checkRequests.length, 1);
  assert.equal(harness.checkRequests[0].text, value);
  assert.equal(harness.renderedOptions.error, "");
});

test("a deep proofread over the text limit names the cause and sends nothing", async () => {
  const harness = createHarness({ value: oversizedText() });
  await flushDeep();
  await harness.messageHandler({ type: "lexicon:highlight", matches: [] });

  await harness.renderedOptions.onDeepProofread();

  assert.equal(harness.deepRequest, null);
  assert.match(harness.renderedOptions.deepError, /too long/);
  assert.ok(!harness.renderedOptions.deepError.includes(SECRET_TEXT));
});

test("an AI tool rejects a selection over the text limit without a request", async () => {
  const harness = createHarness({ value: oversizedText() });
  await flushDeep();
  await harness.messageHandler({ type: "lexicon:highlight", matches: [] });

  const result = await harness.renderedOptions.onTransform("Friendly");

  assert.deepEqual(plain(result), {
    ok: false,
    error: "Please select a shorter passage.",
  });
  assert.equal(harness.transformRequest, null);
});

test("an AI tool accepts a short selection in a field over the text limit", async () => {
  const harness = createHarness({
    value: oversizedText(),
    selection: { start: 0, end: 6, text: "secret" },
  });
  await flushDeep();
  await harness.messageHandler({ type: "lexicon:highlight", matches: [] });

  const result = await harness.renderedOptions.onTransform("Friendly");

  assert.equal(result.ok, true);
  assert.equal(harness.transformRequest.text, "secret");
});

const MAX_FIELDS = 50;

// A page with many fields. Timers run only when a test calls settle().
async function createFieldPage(count) {
  const timers = [];
  const observed = new Set();
  let onMutation = null;
  let onIntersection = null;
  const harness = createHarness({
    values: Array.from({ length: count }, (_, index) => `Field ${index}.`),
    timers,
    globals: {
      MutationObserver: class {
        constructor(callback) {
          onMutation = callback;
        }
        observe() {}
        disconnect() {}
      },
      IntersectionObserver: class {
        constructor(callback) {
          onIntersection = callback;
        }
        // Browsers report the first state soon after observe().
        observe(field) {
          observed.add(field);
          timers.push(() => {
            if (!observed.has(field)) return;
            onIntersection([{ target: field, isIntersecting: true }]);
          });
        }
        unobserve(field) {
          observed.delete(field);
        }
      },
    },
  });
  async function settle() {
    await flushDeep();
    while (timers.length > 0) {
      for (const callback of timers.splice(0)) callback();
      await flushDeep();
    }
  }
  await settle();
  return {
    harness,
    fields: harness.fields,
    observed,
    checkedTexts: () => harness.checkRequests.map((request) => request.text),
    async focus(field) {
      harness.documentListeners.get("focusin")({ target: field });
      await settle();
    },
    async rescan() {
      onMutation();
      await settle();
    },
    async intersect(field) {
      onIntersection([{ target: field, isIntersecting: true }]);
      await settle();
    },
  };
}

test("a page below the field limit has every field checked", async () => {
  const page = await createFieldPage(12);
  assert.equal(page.observed.size, 12);
  assert.equal(new Set(page.checkedTexts()).size, 12);
});

test("a frame tracks and checks at most 50 fields", async () => {
  const page = await createFieldPage(120);
  assert.equal(page.observed.size, MAX_FIELDS);
  assert.equal(new Set(page.checkedTexts()).size, MAX_FIELDS);

  await page.intersect(page.fields[80]);
  assert.ok(!page.checkedTexts().includes("Field 80."));
});

test("focus on a field past the limit makes it active and checks it", async () => {
  const page = await createFieldPage(120);
  await page.focus(page.fields[100]);

  assert.ok(page.checkedTexts().includes("Field 100."));
  const { fields } = page.harness.messageHandler({ type: "lexicon:list-fields" });
  assert.equal(fields.find((field) => field.active)?.preview, "Field 100.");
});

test("a rescan keeps the active field past the limit", async () => {
  const page = await createFieldPage(120);
  // The detector stops at the limit and never reports the last fields.
  const active = page.fields[100];
  await page.focus(active);
  page.fields.splice(100, 1);
  await page.rescan();

  assert.ok(page.observed.has(active));
  const response = page.harness.messageHandler({ type: "lexicon:get-text" });
  assert.equal(response.text, "Field 100.");
});

test("a rescan still drops an active field that is no longer editable", async () => {
  const page = await createFieldPage(3);
  const active = page.fields[2];
  await page.focus(active);
  active.readOnly = true;
  page.fields.splice(2, 1);
  await page.rescan();
  assert.ok(!page.observed.has(active));
});

test("focus on many fields past the limit keeps only the last one", async () => {
  const page = await createFieldPage(120);
  for (const field of page.fields.slice(60, 100)) await page.focus(field);

  assert.equal(page.observed.size, MAX_FIELDS + 1);
  assert.ok(page.observed.has(page.fields[99]));
  assert.ok(!page.observed.has(page.fields[98]));
  assert.ok(page.observed.has(page.fields[0]));
});

test("removed fields free their places for later fields", async () => {
  const page = await createFieldPage(60);
  assert.ok(!page.observed.has(page.fields[59]));

  for (const field of page.fields.slice(0, 20)) field.isConnected = false;
  await page.rescan();

  assert.equal(page.observed.size, 40);
  assert.ok(page.observed.has(page.fields[59]));
  assert.ok(page.checkedTexts().includes("Field 59."));
});

function createInputHarness(options = {}) {
  let messageHandler = null;
  let renderedOptions = null;
  let mutationCallback = null;
  const markedNodes = [];
  const poisonedInputs = new Set();
  const checkRequests = [];
  const deepRequests = [];
  const transformRequests = [];
  const clearedSquiggles = [];
  const appliedSquiggles = [];
  const hiddenFields = [];
  let eligible = true;
  const field = {
    tagName: "INPUT",
    isConnected: true,
    value: options.value ?? "Subject errror line",
    readOnly: false,
    disabled: false,
    listeners: new Map(),
    getAttribute: (name) =>
      String(name).toLowerCase() === "type" ? options.type ?? "text" : null,
    getBoundingClientRect: () => ({
      top: 100,
      bottom: 138,
      left: 40,
      right: 440,
      width: 400,
      height: 38,
    }),
    addEventListener(type, handler) {
      this.listeners.set(type, handler);
    },
    removeEventListener(type) {
      this.listeners.delete(type);
    },
  };
  const timers = [];
  const sandbox = {
    URL,
    document: {
      documentElement: {},
      contains: (node) => node === field && field.isConnected,
      addEventListener() {},
    },
    window: { innerWidth: 1000, innerHeight: 800, addEventListener() {}, removeEventListener() {} },
    location: { hostname: "example.test" },
    setTimeout(callback, delay) {
      if (delay === 0 || options.fireTimers) callback();
      else timers.push(callback);
      return timers.length;
    },
    clearTimeout() {},
    MutationObserver: class {
      constructor(callback) {
        mutationCallback = callback;
      }
      observe(_target, opts) {
        sandbox.__observerOpts = opts;
      }
      disconnect() {}
    },
    browser: {
      runtime: {
        sendMessage(message) {
          if (message.type === "lexicon:get-settings") {
            return { paused: false, disabledSites: [], userDictionary: [] };
          }
          if (message.type === "lexicon:check-text") {
            checkRequests.push(message);
            return { ok: true, matches: [] };
          }
          if (message.type === "lexicon:deep-proofread") {
            deepRequests.push(message);
            return { ok: true, matches: [] };
          }
          if (message.type === "lexicon:transform-text") {
            transformRequests.push(message);
            return { ok: true, text: "Line one\nLine two" };
          }
          return { ok: true };
        },
        onMessage: {
          addListener(handler) {
            messageHandler = handler;
          },
        },
      },
    },
    __lexiconEditable: {
      MAX_FIELDS: 50,
      detectEditableFields: () =>
        eligible && !poisonedInputs.has(field) && !field.readOnly ? [field] : [],
      detectEditableField: () =>
        eligible && !poisonedInputs.has(field) && !field.readOnly ? field : null,
      isVisible: () => true,
      isEditableElement: (target) =>
        eligible && !poisonedInputs.has(target) && !target.readOnly && !target.disabled,
      isInputSizeEligible: () => true,
      markPasswordInputs: (node) => {
        markedNodes.push(node);
      },
      recordPasswordInput: (target, force) => {
        if (force || target.getAttribute?.("type") === "password") {
          poisonedInputs.add(target);
        }
      },
      extractEditableText: (target) => ({
        kind: "input",
        text: String(target.value).replace(/\r\n?/g, "\n"),
        segments: null,
      }),
      normalizeText: (text) => String(text).replace(/\r\n?/g, "\n"),
      normalizeInputText: (text) =>
        String(text).replace(/\r\n?/g, "\n").replace(/\n+/g, " "),
      getSelection: () => null,
      isNotionEditor: () => false,
      isYoutubeEditor: () => false,
      isFrameworkEditor: () => false,
      replaceEditableRange: (target, kind, start, end, text) => {
        const next = kind === "input" ? text.replace(/\r\n?/g, "\n").replace(/\n+/g, " ") : text;
        target.value = target.value.slice(0, start) + next + target.value.slice(end);
        return true;
      },
      replaceEditableText: (target, kind, text) => {
        target.value = kind === "input" ? text.replace(/\r\n?/g, "\n").replace(/\n+/g, " ") : text;
        return true;
      },
      editableFromNode: (node) =>
        node === field && eligible && !poisonedInputs.has(field) && !field.readOnly
          ? field
          : null,
    },
    __lexiconSquiggle: {
      applyFieldSquiggles: (target, ranges, text) => {
        appliedSquiggles.push({ target, ranges, text });
      },
      clearFieldSquiggles: (target) => clearedSquiggles.push(target),
      scrollToMatch: () => true,
    },
    __lexiconSuggestions: {
      fieldInViewport: () => true,
      isSuggestionUiFocus: () => false,
      showField(_field, _matches, opts) {
        renderedOptions = opts;
      },
      hideField: (target) => hiddenFields.push(target),
      hideFieldMatchTooltip() {},
      showFieldMatchTooltip() {},
    },
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox);
  return {
    field,
    timers,
    markedNodes,
    poisonedInputs,
    checkRequests,
    deepRequests,
    transformRequests,
    clearedSquiggles,
    appliedSquiggles,
    hiddenFields,
    setEligible(value) {
      eligible = value;
    },
    get observerOpts() {
      return sandbox.__observerOpts;
    },
    get mutationCallback() {
      return mutationCallback;
    },
    get messageHandler() {
      return messageHandler;
    },
    get renderedOptions() {
      return renderedOptions;
    },
  };
}

test("single-line input applies fixes, collapses newlines on AI transform, and passes fieldKind=input", async () => {
  const h = createInputHarness({ value: "Subject errror line", fireTimers: true });
  await flushDeep();
  assert.equal(h.renderedOptions.fieldKind, "input");
  assert.equal(h.checkRequests.length, 1);

  await h.messageHandler({
    type: "lexicon:highlight",
    matches: [
      { offset: 8, length: 6, message: "Spelling typo", replacements: ["error"] },
    ],
  });
  h.renderedOptions.onApply(0);
  assert.equal(h.field.value, "Subject error line");

  const tr = await h.renderedOptions.onTransform("Rewrite");
  const applied = await h.renderedOptions.onApplyTransform(
    tr.text,
    tr.sourceText,
    tr.selection,
    tr.selectedText,
    tr.tool,
  );
  assert.deepEqual(plain(applied), { ok: true });
  assert.equal(h.field.value, "Line one Line two");
});

test("single-line input skips auto-check below 10 chars while lexicon:get-text and lexicon:highlight still work", async () => {
  const h = createInputHarness({ value: "Meting", fireTimers: true });
  await flushDeep();
  assert.equal(h.checkRequests.length, 0);

  const response = h.messageHandler({ type: "lexicon:get-text" });
  assert.equal(response.ok, true);
  assert.equal(response.kind, "input");
  assert.equal(response.text, "Meting");

  const highlighted = await h.messageHandler({
    type: "lexicon:highlight",
    matches: [
      { offset: 0, length: 6, message: "Spelling typo", replacements: ["Meeting"] },
    ],
  });
  assert.equal(highlighted.ok, true);
  assert.equal(h.appliedSquiggles.length, 1);
  assert.equal(h.appliedSquiggles[0].target, h.field);
  assert.equal(h.appliedSquiggles[0].text, "Meting");
  assert.equal(h.appliedSquiggles[0].ranges.length, 1);
  assert.equal(h.appliedSquiggles[0].ranges[0].start, 0);
  assert.equal(h.appliedSquiggles[0].ranges[0].end, 6);
});

test("MutationObserver synchronously poisons added password nodes and type mutations", async () => {
  const h = createInputHarness({ value: "Secret value here" });
  await flushDeep();
  assert.equal(h.observerOpts.attributes, true);
  assert.deepEqual(plain(h.observerOpts.attributeFilter), ["type"]);
  assert.equal(h.observerOpts.attributeOldValue, true);

  // Frame-0 scan poisons existing password inputs before settings load.
  assert.equal(h.markedNodes.length, 1);
  h.markedNodes.length = 0;

  // Newly mounted subtree is passed to markPasswordInputs synchronously before timers run.
  const addedNode = { tagName: "DIV" };
  h.mutationCallback([{ type: "childList", addedNodes: [addedNode] }]);
  assert.deepEqual(h.markedNodes, [addedNode]);

  // Changing type from "password" to "text" poisons the element immediately.
  h.mutationCallback([
    {
      type: "attributes",
      attributeName: "type",
      target: h.field,
      oldValue: "password",
    },
  ]);
  assert.equal(h.poisonedInputs.has(h.field), true);
  assert.ok(h.hiddenFields.includes(h.field));
  assert.ok(h.clearedSquiggles.includes(h.field));
});

test("pre-send re-verification blocks check, deep proofread, and AI transform when an input becomes excluded", async () => {
  const h = createInputHarness({ value: "Subject errror line" });
  await flushDeep();
  await h.messageHandler({ type: "lexicon:highlight", matches: [] });
  assert.equal(h.checkRequests.length, 0);

  // Simulate late eligibility loss (e.g. readonly / autocomplete change) right before sending.
  h.setEligible(false);
  await h.renderedOptions.onDeepProofread();
  assert.equal(h.deepRequests.length, 0);

  const tr = await h.renderedOptions.onTransform("Friendly");
  assert.equal(tr.ok, false);
  assert.equal(h.transformRequests.length, 0);
  assert.ok(h.hiddenFields.includes(h.field));
});

test("pre-send re-verification blocks scheduled auto-check when an input becomes excluded", async () => {
  const h = createInputHarness({ value: "Subject errror line" });
  await flushDeep();
  assert.equal(h.timers.length, 1);
  h.setEligible(false);
  h.timers.shift()();
  await flushDeep();
  assert.equal(h.checkRequests.length, 0);
  assert.ok(h.hiddenFields.includes(h.field));
});

function createDeferredInputHarness(options = {}) {
  let messageHandler = null;
  let renderedOptions = null;
  let renderedMatches = null;
  const pendingCheck = [];
  const pendingDeep = [];
  const pendingTransform = [];
  const clearedSquiggles = [];
  const hiddenFields = [];
  const observedRoots = [];
  let mutationCallback = null;
  let eligible = true;
  const field = {
    tagName: "INPUT",
    isConnected: true,
    value: options.value ?? "Subject errror line",
    selectionStart: 0,
    selectionEnd: 0,
    readOnly: false,
    disabled: false,
    listeners: new Map(),
    getAttribute: (name) =>
      String(name).toLowerCase() === "type" ? options.type ?? "text" : null,
    getBoundingClientRect: () => ({
      top: 100,
      bottom: 138,
      left: 40,
      right: 440,
      width: 400,
      height: 38,
    }),
    setSelectionRange(start, end) {
      this.selectionStart = start;
      this.selectionEnd = end;
    },
    addEventListener(type, handler) {
      this.listeners.set(type, handler);
    },
    removeEventListener(type) {
      this.listeners.delete(type);
    },
  };
  const timers = [];
  const sandbox = {
    URL,
    document: {
      documentElement: options.documentElement || {},
      contains: (node) => node === field && field.isConnected,
      addEventListener() {},
    },
    window: { innerWidth: 1000, innerHeight: 800, addEventListener() {}, removeEventListener() {} },
    location: { hostname: "example.test" },
    setTimeout(callback, delay) {
      if (delay === 0) callback();
      else timers.push(callback);
      return timers.length;
    },
    clearTimeout() {},
    MutationObserver: class {
      constructor(callback) {
        mutationCallback = callback;
      }
      observe(target, opts) {
        observedRoots.push({ target, opts });
      }
      disconnect() {}
    },
    browser: {
      runtime: {
        sendMessage(message) {
          if (message.type === "lexicon:get-settings") {
            return { paused: false, disabledSites: [], userDictionary: [] };
          }
          if (message.type === "lexicon:check-text") {
            return new Promise((resolve) => pendingCheck.push(resolve));
          }
          if (message.type === "lexicon:deep-proofread") {
            return new Promise((resolve) => pendingDeep.push(resolve));
          }
          if (message.type === "lexicon:transform-text") {
            return new Promise((resolve) => pendingTransform.push(resolve));
          }
          return { ok: true };
        },
        onMessage: {
          addListener(handler) {
            messageHandler = handler;
          },
        },
      },
    },
    __lexiconEditable: {
      MAX_FIELDS: 50,
      detectEditableFields: () =>
        eligible && !field.readOnly && !field.disabled ? [field] : [],
      detectEditableField: () =>
        eligible && !field.readOnly && !field.disabled ? field : null,
      isVisible: () => true,
      isEditableElement: (target) =>
        eligible && !target.readOnly && !target.disabled,
      isInputSizeEligible: () => true,
      markPasswordInputs() {},
      recordPasswordInput() {},
      extractEditableText: (target) => ({
        kind: "input",
        text: String(target.value).replace(/\r\n?/g, "\n"),
        segments: null,
      }),
      normalizeText: (text) => String(text).replace(/\r\n?/g, "\n"),
      normalizeInputText: (text) =>
        String(text).replace(/\r\n?/g, "\n").replace(/\n+/g, " "),
      getSelection: () => null,
      isNotionEditor: () => false,
      isYoutubeEditor: () => false,
      isFrameworkEditor: () => false,
      replaceEditableRange: (target, kind, start, end, text) => {
        const next = kind === "input" ? text.replace(/\r\n?/g, "\n").replace(/\n+/g, " ") : text;
        target.value = target.value.slice(0, start) + next + target.value.slice(end);
        const cursor = start + next.length;
        target.setSelectionRange(cursor, cursor);
        return true;
      },
      replaceEditableText: (target, kind, text) => {
        target.value = kind === "input" ? text.replace(/\r\n?/g, "\n").replace(/\n+/g, " ") : text;
        return true;
      },
      editableFromNode: (node) =>
        node === field && eligible && !field.readOnly && !field.disabled
          ? field
          : null,
    },
    __lexiconSquiggle: {
      applyFieldSquiggles() {},
      clearFieldSquiggles: (target) => clearedSquiggles.push(target),
      scrollToMatch: () => true,
    },
    __lexiconSuggestions: {
      fieldInViewport: () => true,
      isSuggestionUiFocus: () => false,
      showField(_field, matches, opts) {
        renderedMatches = matches;
        renderedOptions = opts;
      },
      hideField: (target) => hiddenFields.push(target),
      hideFieldMatchTooltip() {},
      showFieldMatchTooltip() {},
    },
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox);
  return {
    field,
    timers,
    pendingCheck,
    pendingDeep,
    pendingTransform,
    clearedSquiggles,
    hiddenFields,
    observedRoots,
    setEligible(value) {
      eligible = value;
    },
    get mutationCallback() {
      return mutationCallback;
    },
    get messageHandler() {
      return messageHandler;
    },
    get renderedOptions() {
      return renderedOptions;
    },
    get renderedMatches() {
      return renderedMatches;
    },
    resetRenderedMatches() {
      renderedMatches = null;
    },
  };
}

test("in-flight runDeepProofread does not apply matches if field becomes excluded mid-flight", async () => {
  const h = createDeferredInputHarness({ value: "Subject errror line" });
  await flushDeep();
  await h.messageHandler({ type: "lexicon:highlight", matches: [] });

  const deepPromise = h.renderedOptions.onDeepProofread();
  assert.equal(h.pendingDeep.length, 1);

  h.setEligible(false);
  h.pendingDeep.shift()({
    ok: true,
    matches: [{ offset: 8, length: 6, message: "Deep", replacements: ["error"], deep: true }],
  });
  await deepPromise;
  await flushDeep();

  assert.equal(h.renderedMatches.length, 0);
  assert.ok(h.hiddenFields.includes(h.field));
  assert.ok(h.clearedSquiggles.includes(h.field));
});

test("in-flight runFieldCheck does not render squiggles if field becomes excluded mid-flight", async () => {
  const h = createDeferredInputHarness({ value: "Subject errror line" });
  await flushDeep();
  assert.equal(h.timers.length, 1);
  h.timers.shift()();
  await flushDeep();
  assert.equal(h.pendingCheck.length, 1);

  h.field.readOnly = true;
  h.resetRenderedMatches();
  h.hiddenFields.length = 0;
  h.pendingCheck.shift()({
    ok: true,
    matches: [{ offset: 8, length: 6, message: "Typo", replacements: ["error"] }],
  });
  await flushDeep();

  assert.equal(h.renderedMatches, null);
  assert.ok(h.hiddenFields.includes(h.field));
});

test("in-flight transformField rejects when field becomes excluded mid-flight", async () => {
  const h = createDeferredInputHarness({ value: "Subject errror line" });
  await flushDeep();
  await h.messageHandler({ type: "lexicon:highlight", matches: [] });

  const trPromise = h.renderedOptions.onTransform("Friendly");
  assert.equal(h.pendingTransform.length, 1);

  h.field.disabled = true;
  h.pendingTransform.shift()({ ok: true, text: "Polished subject" });
  const result = await trPromise;

  assert.equal(result.ok, false);
  assert.equal(result.error, "Field is no longer editable.");
  assert.ok(h.hiddenFields.includes(h.field));
});

test("fieldId routes and applyMatch reject a tracked input that became excluded", async () => {
  const h = createDeferredInputHarness({ value: "Subject errror line" });
  await flushDeep();
  await h.messageHandler({
    type: "lexicon:highlight",
    matches: [{ offset: 8, length: 6, message: "Typo", replacements: ["error"] }],
  });
  const listed = h.messageHandler({ type: "lexicon:list-fields" });
  assert.equal(listed.fields.length, 1);
  const fieldId = listed.fields[0].id;
  const savedApply = h.renderedOptions.onApply;

  // Become excluded after initial tracking.
  h.field.readOnly = true;
  assert.equal(h.messageHandler({ type: "lexicon:list-fields" }).fields.length, 0);
  assert.equal(h.messageHandler({ type: "lexicon:select-field", fieldId }).ok, false);
  assert.equal(h.messageHandler({ type: "lexicon:get-text", fieldId }).ok, false);
  assert.equal(
    h.messageHandler({ type: "lexicon:replace-text", fieldId, text: "Mutated" }).ok,
    false,
  );
  savedApply(0);
  assert.equal(h.field.value, "Subject errror line");
});

test("applyMatch on kind=input places caret immediately after the replaced word", async () => {
  const h = createDeferredInputHarness({ value: "Subject errror line" });
  await flushDeep();
  await h.messageHandler({
    type: "lexicon:highlight",
    matches: [{ offset: 8, length: 6, message: "Typo", replacements: ["error"] }],
  });
  h.renderedOptions.onApply(0);
  assert.equal(h.field.value, "Subject error line");
  assert.equal(h.field.selectionStart, 13);
  assert.equal(h.field.selectionEnd, 13);
});

test("MutationObserver attaches to nested open shadow roots discovered on load and in addedNodes", async () => {
  const nestedShadow = { querySelectorAll: () => [] };
  const nestedHost = { shadowRoot: nestedShadow };
  const addedShadow = { querySelectorAll: () => [nestedHost] };
  const addedHost = { shadowRoot: addedShadow };
  const initShadow = { querySelectorAll: () => [] };
  const initHost = { shadowRoot: initShadow };
  const docEl = { querySelectorAll: () => [initHost] };
  const h = createDeferredInputHarness({ documentElement: docEl });
  await flushDeep();

  assert.ok(h.observedRoots.some((entry) => entry.target === initShadow));
  h.mutationCallback([{ type: "childList", addedNodes: [addedHost] }]);
  assert.ok(h.observedRoots.some((entry) => entry.target === addedShadow));
  assert.ok(h.observedRoots.some((entry) => entry.target === nestedShadow));
});

function createControlledContentHarness({
  hostname = "example.test",
  tagName = "TEXTAREA",
  kind = "textarea",
  value = "Subject errror line",
  deferSettings = false,
  rejectSettings = false,
} = {}) {
  let messageHandler = null;
  let resolveSettings = null;
  let eligible = true;
  let renderedMatches = null;
  let renderedOptions = null;
  const timers = [];
  const clearedSquiggles = [];
  const hiddenFields = [];
  let tooltipHidden = 0;
  const sentRequests = [];
  const field = {
    tagName,
    isConnected: true,
    isContentEditable: kind === "contenteditable",
    value,
    readOnly: false,
    disabled: false,
    listeners: new Map(),
    getAttribute: () => null,
    getBoundingClientRect: () => ({ top: 100, bottom: 180, left: 50, right: 400, width: 350, height: 80 }),
    addEventListener(type, handler) {
      this.listeners.set(type, handler);
    },
    removeEventListener(type) {
      this.listeners.delete(type);
    },
  };
  const sandbox = {
    URL,
    document: {
      documentElement: {},
      contains: (node) => node === field && field.isConnected,
      addEventListener() {},
    },
    window: { innerWidth: 1000, innerHeight: 800, addEventListener() {}, removeEventListener() {} },
    location: { hostname },
    setTimeout(callback, delay) {
      if (delay === 0) callback();
      else timers.push(callback);
      return timers.length;
    },
    clearTimeout() {},
    browser: {
      runtime: {
        sendMessage(message) {
          sentRequests.push(message);
          if (message.type === "lexicon:get-settings") {
            if (rejectSettings) return Promise.reject(new Error("storage failed"));
            if (deferSettings) {
              return new Promise((resolve) => {
                resolveSettings = resolve;
              });
            }
            return { paused: false, disabledSites: [], userDictionary: [] };
          }
          if (message.type === "lexicon:check-text") {
            return { ok: true, matches: [] };
          }
          if (message.type === "lexicon:deep-proofread") {
            return { ok: true, matches: [] };
          }
          if (message.type === "lexicon:transform-text") {
            return { ok: true, text: "Polished" };
          }
          return { ok: true };
        },
        onMessage: {
          addListener(handler) {
            messageHandler = handler;
          },
        },
      },
    },
    __lexiconEditable: {
      MAX_FIELDS: 50,
      detectEditableFields: () => (eligible && !field.readOnly && !field.disabled ? [field] : []),
      detectEditableField: () => (eligible && !field.readOnly && !field.disabled ? field : null),
      isVisible: () => true,
      isEditableElement: (target) => eligible && !target.readOnly && !target.disabled,
      isInputSizeEligible: () => true,
      markPasswordInputs() {},
      recordPasswordInput() {},
      extractEditableText: (target) => ({ kind, text: String(target.value), segments: null }),
      normalizeText: (text) => String(text).replace(/\r\n?/g, "\n"),
      getSelection: () => null,
      isNotionEditor: () => false,
      isYoutubeEditor: () => false,
      isFrameworkEditor: () => false,
      replaceEditableRange: (target, _kind, start, end, text) => {
        target.value = target.value.slice(0, start) + text + target.value.slice(end);
        return true;
      },
      replaceEditableText: (target, _kind, text) => {
        target.value = text;
        return true;
      },
      editableFromNode: (node) => (node === field && eligible ? field : null),
    },
    __lexiconSquiggle: {
      applyFieldSquiggles() {},
      clearFieldSquiggles: (target) => clearedSquiggles.push(target),
      scrollToMatch: () => true,
    },
    __lexiconSuggestions: {
      fieldInViewport: () => true,
      isSuggestionUiFocus: () => false,
      showField(_field, matches, opts) {
        renderedMatches = matches;
        renderedOptions = opts;
      },
      hideField: (target) => hiddenFields.push(target),
      hideFieldMatchTooltip: () => { tooltipHidden += 1; },
      showFieldMatchTooltip() {},
    },
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox);
  return {
    field,
    timers,
    sentRequests,
    clearedSquiggles,
    hiddenFields,
    setEligible(v) { eligible = v; },
    resolveSettings(settings) { resolveSettings?.(settings); },
    get messageHandler() { return messageHandler; },
    get renderedMatches() { return renderedMatches; },
    get renderedOptions() { return renderedOptions; },
    get tooltipHidden() { return tooltipHidden; },
  };
}

test("field message handlers return settings-not-ready before settings load", async () => {
  const h = createControlledContentHarness({ deferSettings: true });
  for (const msg of [
    { type: "lexicon:list-fields" },
    { type: "lexicon:select-field", fieldId: "field-1" },
    { type: "lexicon:get-text" },
    { type: "lexicon:highlight", matches: [] },
    { type: "lexicon:replace-text", text: "Updated" },
    { type: "lexicon:replace-selection", text: "Updated" },
  ]) {
    const res = h.messageHandler(msg);
    assert.equal(res.ok, false, msg.type);
    assert.equal(res.error, "settings-not-ready", msg.type);
    assert.equal(res.text, undefined, msg.type);
  }
  h.resolveSettings({ paused: false, disabledSites: [], userDictionary: [] });
  await flushDeep();
  assert.equal(h.messageHandler({ type: "lexicon:get-text" }).ok, true);
});

test("failed settings load disables site access across all field message handlers", async () => {
  const h = createControlledContentHarness({ rejectSettings: true });
  await flushDeep();
  for (const msg of [
    { type: "lexicon:list-fields" },
    { type: "lexicon:select-field", fieldId: "field-1" },
    { type: "lexicon:get-text" },
    { type: "lexicon:highlight", matches: [] },
    { type: "lexicon:replace-text", text: "Updated" },
    { type: "lexicon:replace-selection", text: "Updated" },
  ]) {
    const res = h.messageHandler(msg);
    assert.equal(res.ok, false, msg.type);
    assert.equal(res.error, "site-disabled", msg.type);
  }
});

test("empty hostname fails closed when settings omit siteDisabled", async () => {
  const h = createControlledContentHarness({ hostname: "" });
  await flushDeep();
  const res = h.messageHandler({ type: "lexicon:get-text" });
  assert.equal(res.ok, false);
  assert.equal(res.error, "site-disabled");
});

test("select-field and get-text reject oversized fields without returning text", async () => {
  const h = createControlledContentHarness({ value: oversizedText() });
  await flushDeep();
  const listed = h.messageHandler({ type: "lexicon:list-fields" });
  const fieldId = listed.fields[0].id;
  const selected = h.messageHandler({ type: "lexicon:select-field", fieldId });
  assert.equal(selected.ok, false);
  assert.equal(selected.error, "text-too-long");
  assert.equal(selected.text, undefined);

  const fetched = h.messageHandler({ type: "lexicon:get-text", fieldId });
  assert.equal(fetched.ok, false);
  assert.equal(fetched.error, "text-too-long");
  assert.equal(fetched.text, undefined);
});

for (const [label, tagName, kind] of [
  ["textarea", "TEXTAREA", "textarea"],
  ["contenteditable", "DIV", "contenteditable"],
]) {
  test(`pre-send and pre-apply rechecks tear down visuals and abort on ineligible ${label}`, async () => {
    const h = createControlledContentHarness({ tagName, kind, value: "Subject errror line" });
    await flushDeep();
    h.messageHandler({
      type: "lexicon:highlight",
      matches: [{ offset: 8, length: 6, message: "Typo", replacements: ["error"] }],
    });
    const opts = h.renderedOptions;
    h.sentRequests.length = 0;
    h.clearedSquiggles.length = 0;
    h.hiddenFields.length = 0;

    h.setEligible(false);
    // runFieldCheck via scheduled timer or direct handlers
    await opts.onDeepProofread();
    assert.equal(h.sentRequests.some((m) => m.type === "lexicon:deep-proofread"), false);
    assert.ok(h.clearedSquiggles.includes(h.field));
    assert.ok(h.hiddenFields.includes(h.field));
    assert.ok(h.tooltipHidden > 0);

    // Re-register and test transformField + applyTransform + runFieldCheck
    h.setEligible(true);
    const h2 = createControlledContentHarness({ tagName, kind, value: "Subject errror line" });
    await flushDeep();
    h2.messageHandler({ type: "lexicon:highlight", matches: [] });
    const opts2 = h2.renderedOptions;
    h2.sentRequests.length = 0;
    h2.clearedSquiggles.length = 0;
    h2.hiddenFields.length = 0;
    h2.setEligible(false);

    const trRes = await opts2.onTransform("Friendly");
    assert.equal(trRes.ok, false);
    assert.equal(h2.sentRequests.some((m) => m.type === "lexicon:transform-text"), false);
    assert.ok(h2.clearedSquiggles.includes(h2.field));
    assert.ok(h2.hiddenFields.includes(h2.field));

    const h3 = createControlledContentHarness({ tagName, kind, value: "Subject errror line" });
    await flushDeep();
    h3.messageHandler({ type: "lexicon:highlight", matches: [] });
    const opts3 = h3.renderedOptions;
    h3.clearedSquiggles.length = 0;
    h3.hiddenFields.length = 0;
    h3.setEligible(false);

    const applyRes = opts3.onApplyTransform("Changed text", "Subject errror line", null, null, "Friendly");
    assert.equal(applyRes.ok, false);
    assert.equal(h3.field.value, "Subject errror line");
    assert.ok(h3.clearedSquiggles.includes(h3.field));
    assert.ok(h3.hiddenFields.includes(h3.field));

    const h4 = createControlledContentHarness({ tagName, kind, value: "Subject errror line" });
    await flushDeep();
    assert.equal(h4.timers.length, 1);
    h4.sentRequests.length = 0;
    h4.clearedSquiggles.length = 0;
    h4.hiddenFields.length = 0;
    h4.setEligible(false);
    h4.timers.shift()();
    await flushDeep();
    assert.equal(h4.sentRequests.some((m) => m.type === "lexicon:check-text"), false);
    assert.ok(h4.clearedSquiggles.includes(h4.field));
    assert.ok(h4.hiddenFields.includes(h4.field));
  });
}

test("stale siteDisabled false cannot override a matching disabledSites entry including normalized URL forms", async () => {
  const h = createControlledContentHarness({ hostname: "example.test" });
  await flushDeep();
  h.messageHandler({
    type: "lexicon:highlight",
    matches: [{ offset: 8, length: 6, message: "Typo", replacements: ["error"] }],
  });
  h.clearedSquiggles.length = 0;
  h.hiddenFields.length = 0;

  h.messageHandler({
    type: "lexicon:settings-changed",
    settings: {
      paused: false,
      siteDisabled: false,
      disabledSites: ["https://EXAMPLE.TEST./login"],
      userDictionary: [],
    },
  });

  assert.equal(h.messageHandler({ type: "lexicon:get-text" }).error, "site-disabled");
  assert.equal(h.messageHandler({ type: "lexicon:list-fields" }).error, "site-disabled");
  assert.ok(h.clearedSquiggles.includes(h.field));
  assert.ok(h.hiddenFields.includes(h.field));

  // Subdomain and non-http entries follow exact settings.js matching semantics.
  h.messageHandler({
    type: "lexicon:settings-changed",
    settings: {
      paused: false,
      siteDisabled: false,
      disabledSites: ["sub.example.test", "ftp://example.test"],
      userDictionary: [],
    },
  });
  assert.equal(h.messageHandler({ type: "lexicon:get-text" }).ok, true);

  // Explicit fail-closed siteDisabled: true still disables an allowed hostname.
  h.messageHandler({
    type: "lexicon:settings-changed",
    settings: {
      paused: true,
      siteDisabled: true,
      disabledSites: [],
      userDictionary: [],
    },
  });
  assert.equal(h.messageHandler({ type: "lexicon:get-text" }).error, "site-disabled");
});

test("empty hostname about:blank frame still honors explicit siteDisabled false and fails closed when omitted", async () => {
  const h = createControlledContentHarness({ hostname: "", deferSettings: true });
  h.resolveSettings({
    paused: false,
    siteDisabled: false,
    disabledSites: ["blocked.test"],
    userDictionary: [],
  });
  await flushDeep();
  assert.equal(h.messageHandler({ type: "lexicon:get-text" }).ok, true);

  h.messageHandler({
    type: "lexicon:settings-changed",
    settings: {
      paused: false,
      disabledSites: ["blocked.test"],
      userDictionary: [],
    },
  });
  assert.equal(h.messageHandler({ type: "lexicon:get-text" }).error, "site-disabled");
});

test("early settings-changed before loadSettings keeps settings-not-ready and triggers a refetch", async () => {
  const resolvers = [];
  let getSettingsCalls = 0;
  let messageHandler = null;
  const field = {
    tagName: "TEXTAREA",
    isConnected: true,
    value: "Subject errror line",
    readOnly: false,
    disabled: false,
    getAttribute: () => null,
    getBoundingClientRect: () => ({ top: 100, bottom: 180, left: 50, right: 400, width: 350, height: 80 }),
    addEventListener() {},
    removeEventListener() {},
  };
  const sandbox = {
    URL,
    document: { documentElement: {}, contains: (n) => n === field, addEventListener() {} },
    window: { innerWidth: 1000, innerHeight: 800, addEventListener() {}, removeEventListener() {} },
    location: { hostname: "blocked.test" },
    setTimeout: () => 1,
    clearTimeout() {},
    browser: {
      runtime: {
        sendMessage(message) {
          if (message.type === "lexicon:get-settings") {
            getSettingsCalls += 1;
            return new Promise((resolve, reject) => resolvers.push({ resolve, reject }));
          }
          return { ok: true };
        },
        onMessage: { addListener(handler) { messageHandler = handler; } },
      },
    },
    __lexiconEditable: {
      MAX_FIELDS: 50,
      detectEditableFields: () => [field],
      detectEditableField: () => field,
      isVisible: () => true,
      isEditableElement: () => true,
      extractEditableText: (target) => ({ kind: "textarea", text: target.value, segments: null }),
      normalizeText: (text) => String(text).replace(/\r\n?/g, "\n"),
      getSelection: () => null,
      isNotionEditor: () => false,
      isYoutubeEditor: () => false,
      isFrameworkEditor: () => false,
      editableFromNode: (n) => (n === field ? field : null),
    },
    __lexiconSquiggle: {
      applyFieldSquiggles() {},
      clearFieldSquiggles() {},
      scrollToMatch: () => true,
    },
    __lexiconSuggestions: {
      fieldInViewport: () => true,
      isSuggestionUiFocus: () => false,
      showField() {},
      hideField() {},
      hideFieldMatchTooltip() {},
      showFieldMatchTooltip() {},
    },
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox);

  assert.equal(getSettingsCalls, 1);
  // Early broadcast with stale siteDisabled: false must not unlock before loadSettings resolves.
  assert.deepEqual(
    plain(
      messageHandler({
        type: "lexicon:settings-changed",
        settings: {
          paused: false,
          siteDisabled: false,
          disabledSites: ["blocked.test"],
          userDictionary: [],
        },
      }),
    ),
    { ok: true },
  );
  assert.equal(messageHandler({ type: "lexicon:get-text" }).error, "settings-not-ready");

  // Initial stale snapshot resolves -> triggers one refetch instead of applying stale state.
  resolvers.shift().resolve({
    paused: false,
    siteDisabled: false,
    disabledSites: [],
    userDictionary: [],
  });
  await flushDeep();
  assert.equal(getSettingsCalls, 2);
  assert.equal(messageHandler({ type: "lexicon:get-text" }).error, "settings-not-ready");

  resolvers.shift().resolve({
    paused: false,
    siteDisabled: true,
    disabledSites: ["blocked.test"],
    userDictionary: [],
  });
  await flushDeep();
  assert.equal(messageHandler({ type: "lexicon:get-text" }).error, "site-disabled");

  // If loadSettings rejects after an early broadcast, the frame still fails closed.
  const failing = createControlledContentHarness({
    hostname: "example.test",
    rejectSettings: true,
  });
  failing.messageHandler({
    type: "lexicon:settings-changed",
    settings: {
      paused: false,
      siteDisabled: false,
      disabledSites: [],
      userDictionary: [],
    },
  });
  assert.equal(failing.messageHandler({ type: "lexicon:get-text" }).error, "settings-not-ready");
  await flushDeep();
  assert.equal(failing.messageHandler({ type: "lexicon:get-text" }).error, "site-disabled");
});

function createLocationContentHarness({
  href,
  hostname,
  getSettings,
} = {}) {
  let messageHandler = null;
  const field = {
    tagName: "TEXTAREA",
    isConnected: true,
    value: "Subject errror line",
    readOnly: false,
    disabled: false,
    getAttribute: () => null,
    getBoundingClientRect: () => ({ top: 100, bottom: 180, left: 50, right: 400, width: 350, height: 80 }),
    addEventListener() {},
    removeEventListener() {},
  };
  const location = {};
  if (href !== undefined) location.href = href;
  if (hostname !== undefined) location.hostname = hostname;
  const sandbox = {
    URL,
    document: { documentElement: {}, contains: (n) => n === field, addEventListener() {} },
    window: { innerWidth: 1000, innerHeight: 800, addEventListener() {}, removeEventListener() {} },
    location,
    setTimeout: () => 1,
    clearTimeout() {},
    browser: {
      runtime: {
        sendMessage(message) {
          if (message.type === "lexicon:get-settings") {
            return getSettings();
          }
          return { ok: true };
        },
        onMessage: { addListener(handler) { messageHandler = handler; } },
      },
    },
    __lexiconEditable: {
      MAX_FIELDS: 50,
      detectEditableFields: () => [field],
      detectEditableField: () => field,
      isVisible: () => true,
      isEditableElement: () => true,
      extractEditableText: (target) => ({ kind: "textarea", text: target.value, segments: null }),
      normalizeText: (text) => String(text).replace(/\r\n?/g, "\n"),
      getSelection: () => null,
      isNotionEditor: () => false,
      isYoutubeEditor: () => false,
      isFrameworkEditor: () => false,
      editableFromNode: (n) => (n === field ? field : null),
    },
    __lexiconSquiggle: {
      applyFieldSquiggles() {},
      clearFieldSquiggles() {},
      scrollToMatch: () => true,
    },
    __lexiconSuggestions: {
      fieldInViewport: () => true,
      isSuggestionUiFocus: () => false,
      showField() {},
      hideField() {},
      hideFieldMatchTooltip() {},
      showFieldMatchTooltip() {},
    },
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox);
  return { get messageHandler() { return messageHandler; } };
}

test("invalid get-settings and settings-changed payloads fail closed on non-empty hostnames", async () => {
  for (const [label, payload] of [
    ["undefined", undefined],
    ["null", null],
    ["ok:false", { ok: false, error: "storage-error", disabledSites: [] }],
    ["missing disabledSites", { paused: false }],
  ]) {
    const h = createLocationContentHarness({
      href: "https://bank.example/dashboard",
      hostname: "bank.example",
      getSettings: () => payload,
    });
    await flushDeep();
    assert.equal(
      h.messageHandler({ type: "lexicon:get-text" }).error,
      "site-disabled",
      `get-settings ${label}`,
    );
  }

  for (const [label, payload] of [
    ["undefined", undefined],
    ["null", null],
    ["ok:false", { ok: false, disabledSites: [] }],
    ["missing disabledSites", { paused: false, siteDisabled: false }],
  ]) {
    const h = createLocationContentHarness({
      href: "https://bank.example/dashboard",
      hostname: "bank.example",
      getSettings: () => ({ paused: false, siteDisabled: false, disabledSites: [] }),
    });
    await flushDeep();
    assert.equal(h.messageHandler({ type: "lexicon:get-text" }).ok, true);
    h.messageHandler({ type: "lexicon:settings-changed", settings: payload });
    assert.equal(
      h.messageHandler({ type: "lexicon:get-text" }).error,
      "site-disabled",
      `settings-changed ${label}`,
    );
  }
});

test("non-http(s) location.href fails closed when siteDisabled is omitted", async () => {
  for (const [href, hostname] of [
    ["ftp://example.com/file.txt", "example.com"],
    ["file://localhost/doc.html", "localhost"],
  ]) {
    const h = createLocationContentHarness({
      href,
      hostname,
      getSettings: () => ({ paused: false, disabledSites: [] }),
    });
    await flushDeep();
    assert.equal(
      h.messageHandler({ type: "lexicon:get-text" }).error,
      "site-disabled",
      href,
    );
  }
});

test("five or more rapid settings-changed broadcasts during loadSettings fail closed", async () => {
  const resolvers = [];
  let calls = 0;
  const h = createLocationContentHarness({
    href: "https://bank.example/account",
    hostname: "bank.example",
    getSettings: () => {
      calls += 1;
      return new Promise((resolve) => resolvers.push(resolve));
    },
  });

  const stale = {
    paused: false,
    siteDisabled: false,
    disabledSites: [],
    userDictionary: [],
  };
  for (let i = 0; i < 5; i += 1) {
    h.messageHandler({
      type: "lexicon:settings-changed",
      settings: { paused: false, siteDisabled: true, disabledSites: ["bank.example"] },
    });
    assert.equal(h.messageHandler({ type: "lexicon:get-text" }).error, "settings-not-ready");
    resolvers.shift()(stale);
    await flushDeep();
  }

  assert.equal(calls, 5);
  assert.equal(h.messageHandler({ type: "lexicon:get-text" }).error, "site-disabled");
});


