// Tests for suggestion overlay helpers.
// Run: node --test extension/tests/

import test from "node:test";
import assert from "node:assert/strict";

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const source = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "..", "shared", "suggestions.js"),
  "utf-8",
);
const statusSource = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "..", "shared", "lexStatus.js"),
  "utf-8",
);

function loadSuggestions(windowStub) {
  const sandbox = {
    document: {
      documentElement: { appendChild() {} },
      createElement() {
        return {
          style: {},
          attachShadow() {
            return {
              appendChild() {},
            };
          },
        };
      },
    },
    window: windowStub,
    globalThis: {},
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(statusSource, sandbox);
  vm.runInContext(source, sandbox);
  return sandbox.__lexiconSuggestions;
}

test("fieldInViewport is true when the field intersects the window", () => {
  const api = loadSuggestions({ innerWidth: 1000, innerHeight: 800 });
  const field = {
    getBoundingClientRect: () => ({
      top: 100,
      bottom: 200,
      left: 50,
      right: 400,
    }),
  };
  assert.equal(api.fieldInViewport(field), true);
});

test("fieldInViewport is false when the field is fully below the window", () => {
  const api = loadSuggestions({ innerWidth: 1000, innerHeight: 800 });
  const field = {
    getBoundingClientRect: () => ({
      top: 900,
      bottom: 1100,
      left: 50,
      right: 400,
    }),
  };
  assert.equal(api.fieldInViewport(field), false);
});

test("fieldInViewport is false when the field is fully above the window", () => {
  const api = loadSuggestions({ innerWidth: 1000, innerHeight: 800 });
  const field = {
    getBoundingClientRect: () => ({
      top: -200,
      bottom: -40,
      left: 50,
      right: 400,
    }),
  };
  assert.equal(api.fieldInViewport(field), false);
});

test("badgePosition clamps to the visible part of a tall field", () => {
  const api = loadSuggestions({ innerWidth: 1000, innerHeight: 800 });
  const field = {
    getBoundingClientRect: () => ({
      top: 100,
      bottom: 2000,
      left: 50,
      right: 500,
    }),
  };
  const pos = api.badgePosition(field);
  assert.ok(pos.top <= 800 - 8);
  assert.ok(pos.top >= 100);
  assert.ok(pos.left <= 1000 - 8 - 26 || pos.left <= 500);
});

test("panelPosition opens above the badge and right-aligns to it", () => {
  const api = loadSuggestions({ innerWidth: 1000, innerHeight: 800 });
  const badge = { left: 700, top: 500 };
  const panel = api.panelPosition(badge, 200);
  assert.equal(panel.left, 700 + 26 - 320);
  assert.equal(panel.top, 500 - 8 - 200);
});

test("panelPosition flips below the badge when there is no room above", () => {
  const api = loadSuggestions({ innerWidth: 1000, innerHeight: 800 });
  const badge = { left: 700, top: 40 };
  const panel = api.panelPosition(badge, 200);
  assert.equal(panel.top, 40 + 26 + 8);
});

test("panelPosition lifts above a short editor instead of covering it", () => {
  const api = loadSuggestions({ innerWidth: 1000, innerHeight: 800 });
  const badge = { left: 700, top: 534 };
  const field = { left: 200, right: 700, top: 500, bottom: 560, height: 60 };
  const panel = api.panelPosition(badge, 200, field);
  assert.ok(panel.top + 200 <= field.top - 8);
});

test("shows offline badge and messaging when backend is offline", () => {
  let rootEl = null;
  const sandbox = {
    document: {
      documentElement: { appendChild() {} },
      createElement(tag) {
        const el = {
          tagName: tag.toUpperCase(),
          className: "",
          classList: {
            classes: new Set(),
            add(...cls) { cls.forEach((c) => this.classes.add(c)); },
            remove(...cls) { cls.forEach((c) => this.classes.delete(c)); },
            toggle(cls, val) { if (val) this.classes.add(cls); else this.classes.delete(cls); },
            contains(cls) { return this.classes.has(cls); },
          },
          style: {},
          children: [],
          textContent: "",
          title: "",
          hidden: false,
          appendChild(child) { this.children.push(child); return child; },
          replaceChildren(...nodes) { this.children = nodes; },
          addEventListener() {},
          removeEventListener() {},
          setAttribute() {},
          attachShadow() {
            rootEl = {
              children: [],
              appendChild(c) { this.children.push(c); return c; },
            };
            return rootEl;
          },
        };
        return el;
      },
    },
    window: {
      innerWidth: 1000,
      innerHeight: 800,
      addEventListener() {},
      removeEventListener() {},
    },
    globalThis: {},
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(statusSource, sandbox);
  vm.runInContext(source, sandbox);
  const api = sandbox.__lexiconSuggestions;

  const field = {
    getBoundingClientRect: () => ({ top: 100, bottom: 200, left: 50, right: 400 }),
  };

  api.show(field, [], { offline: true });
  const state = api.state();
  const badgeEl = state.badgeEl;
  assert.equal(badgeEl.classList.contains("no-connection"), true);
  assert.equal(badgeEl.classList.contains("clean"), false);
  assert.equal(badgeEl.children[0].src, "icons/lex-no-connection.svg");
  assert.equal(badgeEl.title, "I can’t reach the local engine.");
});

test("shows an operation error instead of an all-clear state", () => {
  let rootEl = null;
  const sandbox = {
    document: {
      documentElement: { appendChild() {} },
      createElement(tag) {
        const el = {
          tagName: tag.toUpperCase(),
          className: "",
          classList: {
            classes: new Set(),
            add(...cls) { cls.forEach((c) => this.classes.add(c)); },
            remove(...cls) { cls.forEach((c) => this.classes.delete(c)); },
            toggle(cls, val) { if (val) this.classes.add(cls); else this.classes.delete(cls); },
            contains(cls) { return this.classes.has(cls); },
          },
          style: {},
          children: [],
          textContent: "",
          title: "",
          hidden: false,
          appendChild(child) { this.children.push(child); return child; },
          replaceChildren(...nodes) { this.children = nodes; },
          addEventListener() {},
          removeEventListener() {},
          setAttribute() {},
          attachShadow() {
            rootEl = {
              children: [],
              appendChild(c) { this.children.push(c); return c; },
            };
            return rootEl;
          },
        };
        return el;
      },
    },
    window: {
      innerWidth: 1000,
      innerHeight: 800,
      addEventListener() {},
      removeEventListener() {},
    },
    globalThis: {},
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(statusSource, sandbox);
  vm.runInContext(source, sandbox);
  const api = sandbox.__lexiconSuggestions;

  const field = {
    getBoundingClientRect: () => ({ top: 100, bottom: 200, left: 50, right: 400 }),
  };

  api.show(field, [], { error: "Request failed: 500" });
  const state = api.state();
  assert.equal(state.badgeEl.classList.contains("error"), true);
  assert.equal(state.badgeEl.title, "Something went wrong.");
});

test(
  "keeps independent badges for multiple fields and exposes dictionary action",
  async () => {
  let rootEl = null;
  const makeElement = (tag) => ({
    tagName: tag.toUpperCase(),
    className: "",
    classList: {
      classes: new Set(),
      add(...classes) {
        classes.forEach((name) => this.classes.add(name));
      },
      remove(...classes) {
        classes.forEach((name) => this.classes.delete(name));
      },
      toggle(name, value) {
        if (value) this.classes.add(name);
        else this.classes.delete(name);
      },
      contains(name) {
        return this.classes.has(name);
      },
    },
    style: {},
    children: [],
    hidden: false,
    textContent: "",
    title: "",
    listeners: {},
    offsetHeight: 100,
    scrollCalls: [],
    appendChild(child) {
      this.children.push(child);
      return child;
    },
    replaceChildren(...nodes) {
      this.children = nodes;
    },
    addEventListener(type, handler) {
      this.listeners[type] = handler;
    },
    removeEventListener() {},
    setAttribute() {},
    scrollIntoView(options) {
      this.scrollCalls.push(options);
    },
    remove() {},
    attachShadow() {
      rootEl = {
        children: [],
        appendChild(child) {
          this.children.push(child);
          return child;
        },
      };
      return rootEl;
    },
  });
  const sandbox = {
    document: {
      documentElement: { appendChild() {} },
      createElement: makeElement,
    },
    window: {
      innerWidth: 1000,
      innerHeight: 800,
      addEventListener() {},
      removeEventListener() {},
    },
    globalThis: {},
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(statusSource, sandbox);
  vm.runInContext(source, sandbox);
  const api = sandbox.__lexiconSuggestions;
  const makeField = (top) => ({
    tagName: "TEXTAREA",
    getBoundingClientRect: () => ({
      top,
      bottom: top + 80,
      left: 50,
      right: 400,
      height: 80,
    }),
    addEventListener() {},
    removeEventListener() {},
  });
  const field1 = makeField(100);
  const field2 = makeField(300);
  const match = {
    offset: 0,
    length: 3,
    message: "Spelling issue",
    replacements: ["The"],
  };

  let addedMatch = null;
  let focusedMatchIndex = null;
  api.showField(field1, [match], {
    onFocusMatch: (index) => {
      focusedMatchIndex = index;
    },
    onAddToDictionary: async (selected) => {
      addedMatch = selected;
      return true;
    },
  });
  api.showField(field2, []);

  assert.equal(api.fieldStates().length, 2);
  assert.equal(api.fieldState(field1).badgeEl.children[1].textContent, "1");
  assert.equal(api.fieldState(field1).badgeEl.children[0].src, "icons/lex-issues.svg");
  assert.equal(api.fieldState(field2).badgeEl.children[0].src, "icons/lex-all-clear.svg");
  assert.ok(rootEl.children.length >= 7);
  const actions =
    api.fieldState(field1).panelEl.children[1].children[0].children[1];
  const row = api.fieldState(field1).panelEl.children[1].children[0];
  api.fieldState(field1).badgeEl.listeners.click({
    preventDefault() {},
    stopPropagation() {},
  });
  assert.equal(api.fieldState(field1).panelOpen, true);
  api.scrollFieldMatchIntoView(field1, 0);
  assert.equal(row.classList.contains("active"), true);
  assert.equal(row.scrollCalls.length, 1);
  assert.equal(row.scrollCalls[0].block, "nearest");
  row.listeners.click({ target: row });
  assert.equal(focusedMatchIndex, 0);
  const dictionary = actions.children[actions.children.length - 1];
  assert.equal(dictionary.className, "dictionary");
  assert.equal(dictionary.textContent, "Add to Dictionary");
  await dictionary.listeners.click();
  assert.equal(addedMatch, match);
  api.showFieldMatchTooltip(
    field1,
    match,
    { top: 100, bottom: 180, left: 50, right: 400 },
    {
      onAddToDictionary: async (selected) => {
        addedMatch = selected;
        return true;
      },
    },
  );
  const tooltipActions = api.fieldState(field1).tooltipEl.children[2];
  const tooltipDictionary =
    tooltipActions.children[tooltipActions.children.length - 1];
  assert.equal(tooltipDictionary.textContent, "Add to Dictionary");
  await tooltipDictionary.listeners.click({
    preventDefault() {},
    stopPropagation() {},
  });
  assert.equal(addedMatch, match);
  api.setCheckingField(field1);
  assert.equal(
    api.fieldState(field1).badgeEl.children[0].src,
    "icons/lex-checking.svg",
  );
  api.updateField(field1, []);
  assert.equal(
    api.fieldState(field1).badgeEl.children[0].src,
    "icons/lex-all-clear.svg",
  );
  api.showField(field1, [], { aiError: "model failed" });
  assert.equal(
    api.fieldState(field1).badgeEl.children[0].src,
    "icons/lex-error.svg",
  );
  api.hideField(field1);
  assert.equal(api.fieldStates().length, 1);
  },
);

test("tooltip stays open briefly after squiggle deactivation so the pointer can reach it", async () => {
  let rootEl = null;
  const makeElement = (tag) => ({
    tagName: tag.toUpperCase(),
    className: "",
    classList: {
      classes: new Set(),
      add(...classes) {
        classes.forEach((name) => this.classes.add(name));
      },
      remove(...classes) {
        classes.forEach((name) => this.classes.delete(name));
      },
      toggle(name, value) {
        if (value) this.classes.add(name);
        else this.classes.delete(name);
      },
    },
    style: {},
    children: [],
    hidden: false,
    textContent: "",
    title: "",
    listeners: {},
    offsetHeight: 100,
    onmouseenter: null,
    onmouseleave: null,
    appendChild(child) {
      this.children.push(child);
      return child;
    },
    replaceChildren(...nodes) {
      this.children = nodes;
    },
    addEventListener() {},
    removeEventListener() {},
    setAttribute() {},
    remove() {},
    attachShadow() {
      rootEl = {
        children: [],
        appendChild(child) {
          this.children.push(child);
          return child;
        },
      };
      return rootEl;
    },
  });
  const sandbox = {
    document: {
      documentElement: { appendChild() {} },
      createElement: makeElement,
    },
    window: {
      innerWidth: 1000,
      innerHeight: 800,
      addEventListener() {},
      removeEventListener() {},
      setTimeout,
      clearTimeout,
    },
    setTimeout,
    clearTimeout,
    globalThis: {},
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox);
  const api = sandbox.__lexiconSuggestions;
  const field = {
    tagName: "TEXTAREA",
    getBoundingClientRect: () => ({
      top: 100,
      bottom: 180,
      left: 50,
      right: 400,
      height: 80,
    }),
    addEventListener() {},
    removeEventListener() {},
  };
  const match = {
    offset: 0,
    length: 3,
    message: "Spelling issue",
    replacements: ["The"],
  };

  api.showField(field, [match]);
  api.showFieldMatchTooltip(
    field,
    match,
    { top: 100, bottom: 120, left: 50, right: 120 },
  );
  const tooltip = api.fieldState(field).tooltipEl;
  assert.equal(tooltip.hidden, false);

  api.scheduleHideFieldMatchTooltip(field);
  assert.equal(tooltip.hidden, false);
  await new Promise((resolve) => setTimeout(resolve, 250));
  assert.equal(tooltip.hidden, true);

  api.showFieldMatchTooltip(
    field,
    match,
    { top: 100, bottom: 120, left: 50, right: 120 },
  );
  api.scheduleHideFieldMatchTooltip(field);
  tooltip.onmouseenter();
  await new Promise((resolve) => setTimeout(resolve, 250));
  assert.equal(tooltip.hidden, false);
});

test("Tone uses a dedicated badge popover and keeps the proofread panel clear", async () => {
  let rootEl = null;
  const makeElement = (tag) => ({
    tagName: tag.toUpperCase(),
    className: "",
    classList: {
      classes: new Set(),
      add(...classes) {
        classes.forEach((name) => this.classes.add(name));
      },
      remove(...classes) {
        classes.forEach((name) => this.classes.delete(name));
      },
      toggle(name, value) {
        if (value) this.classes.add(name);
        else this.classes.delete(name);
      },
    },
    style: {},
    children: [],
    hidden: false,
    textContent: "",
    title: "",
    listeners: {},
    offsetHeight: 100,
    appendChild(child) {
      this.children.push(child);
      return child;
    },
    replaceChildren(...nodes) {
      this.children = nodes;
    },
    addEventListener(type, handler) {
      this.listeners[type] = handler;
    },
    removeEventListener() {},
    setAttribute() {},
    remove() {},
    attachShadow() {
      rootEl = {
        children: [],
        appendChild(child) {
          this.children.push(child);
          return child;
        },
      };
      return rootEl;
    },
  });
  const sandbox = {
    document: {
      documentElement: { appendChild() {} },
      createElement: makeElement,
    },
    window: {
      innerWidth: 1000,
      innerHeight: 800,
      addEventListener() {},
      removeEventListener() {},
    },
    globalThis: {},
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox);
  const api = sandbox.__lexiconSuggestions;
  const field = {
    tagName: "TEXTAREA",
    getBoundingClientRect: () => ({
      top: 100,
      bottom: 180,
      left: 50,
      right: 400,
      height: 80,
    }),
    addEventListener() {},
    removeEventListener() {},
  };
  let selectedTool = "";
  let replacement = null;
  api.showField(field, [], {
    onTransform: async (tool) => {
      selectedTool = tool;
      return { ok: true, text: "Improved text", sourceText: "Original text" };
    },
    onApplyTransform: async (text, sourceText) => {
      replacement = { text, sourceText };
      return { ok: true };
    },
  });

  const state = api.fieldState(field);
  assert.equal(
    state.panelEl.children.some((child) => child.className === "ai"),
    false,
  );
  state.aiTriggerEl.listeners.click({
    preventDefault() {},
    stopPropagation() {},
  });
  assert.equal(state.aiTriggerEl.children[1].textContent, "Tone");
  assert.match(state.aiTriggerEl.children[0].innerHTML, /M252,152/);
  const ai = state.aiPanelEl.children.find((child) => child.className === "ai");
  assert.ok(ai);
  const controls = ai.children[0];
  const select = controls.children[0];
  select.value = "Friendly";
  const run = controls.children[1];
  run.listeners.click();
  await new Promise((resolve) => setTimeout(resolve, 10));

  assert.equal(selectedTool, "Friendly");
  const resultAi = state.aiPanelEl.children.find(
    (child) => child.className === "ai",
  );
  assert.equal(resultAi.children[1].textContent, "Improved text");
  const replace = resultAi.children[2];
  replace.listeners.click();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(replacement, {
    text: "Improved text",
    sourceText: "Original text",
  });
});

test("Structure tools in AI panel display in dropdown and use Replace selection label", async () => {
  const api = makePanelHarness();
  const field = {
    value: "Initial draft.",
    getBoundingClientRect: () => ({
      top: 100,
      left: 100,
      right: 300,
      bottom: 180,
      width: 200,
      height: 80,
    }),
    addEventListener() {},
    removeEventListener() {},
  };
  api.showField(field, [], {
    onTransform: async (tool) => {
      return { ok: true, text: "- Point one\n- Point two", sourceText: "Initial draft.", tool };
    },
    onApplyTransform: async () => ({ ok: true }),
  });

  const state = api.fieldState(field);
  state.aiTriggerEl.listeners.click({
    preventDefault() {},
    stopPropagation() {},
  });
  const ai = state.aiPanelEl.children.find((child) => child.className === "ai");
  const controls = ai.children[0];
  const select = controls.children[0];
  const options = select.children.map((opt) => opt.value);
  assert.ok(options.includes("Summary"));
  assert.ok(options.includes("Key Points"));
  assert.ok(options.includes("List"));
  assert.ok(!options.includes("Continue"));
  assert.ok(!options.includes("Table"));

  select.value = "Key Points";
  const run = controls.children[1];
  run.listeners.click();
  await new Promise((resolve) => setTimeout(resolve, 10));

  const resultAi = state.aiPanelEl.children.find(
    (child) => child.className === "ai",
  );
  assert.equal(resultAi.children[1].textContent, "- Point one\n- Point two");
  const replace = resultAi.children[2];
  assert.equal(replace.textContent, "Replace selection");
});

function makePanelHarness() {
  let rootEl = null;
  const makeElement = (tag) => ({
    tagName: tag.toUpperCase(),
    className: "",
    classList: {
      classes: new Set(),
      add(...classes) {
        classes.forEach((name) => this.classes.add(name));
      },
      remove(...classes) {
        classes.forEach((name) => this.classes.delete(name));
      },
      toggle(name, value) {
        if (value) this.classes.add(name);
        else this.classes.delete(name);
      },
    },
    style: {},
    children: [],
    hidden: false,
    textContent: "",
    title: "",
    value: "",
    listeners: {},
    offsetHeight: 100,
    appendChild(child) {
      this.children.push(child);
      return child;
    },
    replaceChildren(...nodes) {
      this.children = nodes;
    },
    addEventListener(type, handler) {
      this.listeners[type] = handler;
    },
    removeEventListener() {},
    setAttribute() {},
    remove() {},
    attachShadow() {
      rootEl = {
        children: [],
        appendChild(child) {
          this.children.push(child);
          return child;
        },
      };
      return rootEl;
    },
  });
  const sandbox = {
    document: {
      documentElement: { appendChild() {} },
      createElement: makeElement,
    },
    window: {
      innerWidth: 1000,
      innerHeight: 800,
      addEventListener() {},
      removeEventListener() {},
    },
    globalThis: {},
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox);
  vm.runInContext(statusSource, sandbox);
  return sandbox.__lexiconSuggestions;
}

const EXPRESS_TONES_FIXTURE = {
  auto: "Auto text.",
  professional: "Professional text.",
  casual: "Casual text.",
  friendly: "Friendly text.",
  formal: "Formal text.",
  concise: "Concise text.",
};

test("expressToneModel shapes picker data with a language badge", async () => {
  const api = makePanelHarness();
  const model = api.expressToneModel(
    { detectedLanguage: "Spanish", tones: EXPRESS_TONES_FIXTURE },
    "casual",
  );
  assert.equal(model.usable, true);
  assert.equal(model.badge, "Spanish -> English");
  assert.equal(model.activeTone, "casual");
  assert.equal(model.preview, "Casual text.");
  // Compare serialized: values cross the vm sandbox realm boundary.
  assert.equal(
    JSON.stringify(model.tones.map((tone) => tone.key)),
    JSON.stringify(["auto", "professional", "casual", "friendly", "formal", "concise"]),
  );
  assert.equal(
    JSON.stringify(model.tones.map((tone) => tone.label)),
    JSON.stringify(["Auto", "Professional", "Casual", "Friendly", "Formal", "Concise"]),
  );
});

test("expressToneModel falls back without a badge for unknown input", async () => {
  const api = makePanelHarness();
  const unknown = api.expressToneModel(
    { detectedLanguage: "Unknown", tones: EXPRESS_TONES_FIXTURE },
    "pirate",
  );
  assert.equal(unknown.badge, "");
  assert.equal(unknown.activeTone, "auto");
  assert.equal(unknown.preview, "Auto text.");
  const broken = api.expressToneModel(null, null);
  assert.equal(broken.usable, false);
  assert.equal(broken.badge, "");
});

test("Express in English runs in the badge panel with a tone picker", async () => {
  const api = makePanelHarness();
  const field = {
    tagName: "TEXTAREA",
    getBoundingClientRect: () => ({
      top: 100,
      bottom: 180,
      left: 50,
      right: 400,
      height: 80,
    }),
    addEventListener() {},
    removeEventListener() {},
  };
  let pickedTool = "";
  let replacement = null;
  api.showField(field, [], {
    onTransform: async (tool) => {
      pickedTool = tool;
      if (tool === "Express in English") {
        return {
          ok: true,
          express: true,
          detectedLanguage: "Spanish",
          tones: EXPRESS_TONES_FIXTURE,
          sourceText: "Hola.",
          selectedText: "Hola.",
          selection: { start: 0, end: 5 },
        };
      }
      return { ok: true, text: "Improved text", sourceText: "Hola." };
    },
    onApplyTransform: async (text, sourceText) => {
      replacement = { text, sourceText };
      return { ok: true };
    },
  });

  const state = api.fieldState(field);
  state.aiTriggerEl.listeners.click({
    preventDefault() {},
    stopPropagation() {},
  });
  const ai = state.aiPanelEl.children.find((child) => child.className === "ai");
  assert.ok(ai);
  const controls = ai.children[0];
  const select = controls.children[0];
  assert.ok(
    select.children.map((option) => option.value).includes("Express in English"),
  );
  assert.equal(select.children[0].value, "Express in English");
  select.value = "Express in English";
  const run = controls.children[1];
  run.listeners.click();
  await new Promise((resolve) => setTimeout(resolve, 10));

  assert.equal(pickedTool, "Express in English");
  const resultAi = state.aiPanelEl.children.find(
    (child) => child.className === "ai",
  );
  const badge = resultAi.children.find((child) => child.className === "ai-lang");
  assert.equal(badge.textContent, "Spanish -> English");
  const tonesRow = resultAi.children.find(
    (child) => child.className === "ai-tones",
  );
  assert.equal(tonesRow.children.length, 6);
  const preview = resultAi.children.find(
    (child) => child.className === "ai-result",
  );
  assert.equal(preview.textContent, "Auto text.");
  const casualChip = tonesRow.children[2];
  casualChip.listeners.click();
  const updatedAi = state.aiPanelEl.children.find(
    (child) => child.className === "ai",
  );
  const updatedPreview = updatedAi.children.find(
    (child) => child.className === "ai-result",
  );
  assert.equal(updatedPreview.textContent, "Casual text.");
  const replace = updatedAi.children.find(
    (child) => child.className === "ai-replace",
  );
  replace.listeners.click();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(replacement, {
    text: "Casual text.",
    sourceText: "Hola.",
  });
});

function loadPanelHarness({ resize } = {}) {
  const makeElement = (tag) => ({
    tagName: tag.toUpperCase(),
    className: "",
    classList: {
      classes: new Set(),
      add(...classes) {
        classes.forEach((name) => this.classes.add(name));
      },
      remove(...classes) {
        classes.forEach((name) => this.classes.delete(name));
      },
      toggle(name, value) {
        if (value) this.classes.add(name);
        else this.classes.delete(name);
      },
      contains(name) {
        return this.classes.has(name);
      },
    },
    style: {},
    children: [],
    hidden: false,
    textContent: "",
    title: "",
    value: "",
    disabled: false,
    listeners: {},
    offsetHeight: 100,
    scrollCalls: [],
    appendChild(child) {
      this.children.push(child);
      return child;
    },
    replaceChildren(...nodes) {
      this.children = nodes;
    },
    addEventListener(type, handler) {
      this.listeners[type] = handler;
    },
    removeEventListener() {},
    setAttribute() {},
    scrollIntoView(options) {
      this.scrollCalls.push(options);
    },
    remove() {},
    attachShadow() {
      return {
        children: [],
        appendChild(child) {
          this.children.push(child);
          return child;
        },
      };
    },
  });
  const sandbox = {
    document: {
      documentElement: { appendChild() {} },
      createElement: makeElement,
    },
    window: {
      innerWidth: 1000,
      innerHeight: 800,
      addEventListener() {},
      removeEventListener() {},
      ...(resize === undefined
        ? {}
        : { getComputedStyle: () => ({ resize }) }),
    },
    globalThis: {},
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(statusSource, sandbox);
  vm.runInContext(source, sandbox);
  const field = {
    tagName: "TEXTAREA",
    getBoundingClientRect: () => ({
      top: 100,
      bottom: 180,
      left: 50,
      right: 400,
      height: 80,
    }),
    addEventListener() {},
    removeEventListener() {},
  };
  return { api: sandbox.__lexiconSuggestions, field };
}

test("marks deep clarity rows with a distinct class", () => {
  const { api, field } = loadPanelHarness();
  api.showField(
    field,
    [
      {
        offset: 0,
        length: 3,
        message: "Possible typo",
        replacements: ["The"],
      },
      {
        offset: 10,
        length: 17,
        message: "Deep proofread suggestion.",
        replacements: ["capable of handling"],
        deep: true,
      },
    ],
    {},
  );
  const rows = api.fieldState(field).panelEl.children[1].children;
  assert.equal(rows.length, 2);
  assert.ok(!rows[0].className.includes("deep"));
  assert.ok(rows[1].className.includes("deep"));
});

test("invites a deeper check after suggestion activity empties the list", () => {
  const { api, field } = loadPanelHarness();
  let deepRuns = 0;
  api.showField(field, [], {
    deepOffer: "invite",
    onDeepProofread: () => {
      deepRuns += 1;
    },
  });
  const list = api.fieldState(field).panelEl.children[1];
  const invite = list.children.find((child) =>
    String(child.className || "").includes("deep-invite"),
  );
  assert.ok(invite);
  const run = invite.children.find((child) =>
    String(child.className || "").includes("deep-run"),
  );
  assert.equal(run.textContent, "Run Deep Proofread");
  run.listeners.click();
  assert.equal(deepRuns, 1);
});

test("shows no invite for a quiet field", () => {
  const { api, field } = loadPanelHarness();
  api.showField(field, [], {});
  const list = api.fieldState(field).panelEl.children[1];
  assert.ok(
    !list.children.some((child) =>
      String(child.className || "").includes("deep-invite"),
    ),
  );
});

test("names the deeper run while it checks", () => {
  const { api, field } = loadPanelHarness();
  api.showField(field, [], { checking: true, deepRunning: true });
  const list = api.fieldState(field).panelEl.children[1];
  assert.equal(
    list.children[0].textContent,
    "Running a deeper clarity check…",
  );
});

test("names a deep run that found nothing more", () => {
  const { api, field } = loadPanelHarness();
  api.showField(field, [], { deepEmptyNote: true });
  const list = api.fieldState(field).panelEl.children[1];
  assert.equal(
    list.children[0].textContent,
    "Deep proofread found nothing more.",
  );
});

test("deep failure names its cause with a Try again action", () => {
  const { api, field } = loadPanelHarness();
  let retries = 0;
  api.showField(field, [], {
    error: "backend_unreachable",
    deepError: "Lexicon engine stopped responding. Restart it, then try again.",
    onDeepProofread: () => {
      retries += 1;
    },
  });
  const list = api.fieldState(field).panelEl.children[1];
  assert.ok(
    list.children[0].textContent.includes("stopped responding"),
  );
  const retry = list.children.find(
    (child) =>
      String(child.className || "").includes("deep-invite") &&
      child.children.some((button) => button.textContent === "Try again"),
  );
  assert.ok(retry);
  const button = retry.children.find((child) => child.textContent === "Try again");
  button.listeners.click();
  assert.equal(retries, 1);
});

test("plain errors show no Try again action", () => {
  const { api, field } = loadPanelHarness();
  api.showField(field, [], { error: "check_failed" });
  const list = api.fieldState(field).panelEl.children[1];
  assert.equal(
    list.children[0].textContent,
    "Something went wrong. Try proofreading again.",
  );
  assert.ok(
    !list.children.some((child) =>
      (child.children || []).some((button) => button.textContent === "Try again"),
    ),
  );
});

const dragMatch = {
  offset: 0,
  length: 3,
  message: "Possible typo",
  replacements: ["The"],
};

function openPanel(api, field) {
  api.showField(field, [dragMatch], {});
  api.fieldState(field).badgeEl.listeners.click({
    preventDefault() {},
    stopPropagation() {},
  });
  return api.fieldState(field).panelEl;
}

function panelHeadHandle(panel) {
  const head = panel.children[0];
  return head.children.find((child) =>
    String(child.className || "").includes("drag-handle"),
  );
}

test("panel drag handle uses the Phosphor dots icon", () => {
  const { api, field } = loadPanelHarness();
  const panel = openPanel(api, field);
  const handle = panelHeadHandle(panel);
  const icon = handle.children.find((child) =>
    String(child.className || "").includes("drag-icon"),
  );
  assert.ok(icon);
  assert.ok(String(icon.innerHTML || "").includes("<svg"));
  assert.ok(String(icon.innerHTML || "").includes("M76,92"));
});

test("panel header offers a drag handle that moves the panel", () => {
  const { api, field } = loadPanelHarness();
  const panel = openPanel(api, field);
  const handle = panelHeadHandle(panel);
  assert.ok(handle);
  const beforeLeft = Number.parseFloat(panel.style.left);
  const beforeTop = Number.parseFloat(panel.style.top);

  handle.listeners.pointerdown({
    button: 0,
    clientX: 100,
    clientY: 100,
    pointerId: 1,
    preventDefault() {},
    stopPropagation() {},
  });
  handle.listeners.pointermove({ clientX: 130, clientY: 85, preventDefault() {} });
  handle.listeners.pointerup({});

  assert.equal(api.fieldState(field).dragOffset.x, 30);
  assert.equal(api.fieldState(field).dragOffset.y, -15);
  assert.equal(panel.style.left, `${beforeLeft + 30}px`);
  assert.equal(panel.style.top, `${beforeTop - 15}px`);
});

test("panel drag ignores non-primary buttons", () => {
  const { api, field } = loadPanelHarness();
  const panel = openPanel(api, field);
  const handle = panelHeadHandle(panel);
  handle.listeners.pointerdown({
    button: 2,
    clientX: 100,
    clientY: 100,
    pointerId: 1,
    preventDefault() {},
    stopPropagation() {},
  });
  assert.equal(handle.listeners.pointermove, undefined);
  assert.equal(api.fieldState(field).dragOffset, null);
});

test("panel drag clamps to the viewport", () => {
  const { api, field } = loadPanelHarness();
  const panel = openPanel(api, field);
  const handle = panelHeadHandle(panel);
  handle.listeners.pointerdown({
    button: 0,
    clientX: 500,
    clientY: 400,
    pointerId: 1,
    preventDefault() {},
    stopPropagation() {},
  });
  handle.listeners.pointermove({ clientX: -5000, clientY: 5000, preventDefault() {} });
  handle.listeners.pointerup({});
  assert.equal(panel.style.left, "8px");
  assert.ok(Number.parseFloat(panel.style.top) <= 800 - 48);
});

test("panel drag offset survives re-renders", () => {
  const { api, field } = loadPanelHarness();
  const panel = openPanel(api, field);
  const handle = panelHeadHandle(panel);
  handle.listeners.pointerdown({
    button: 0,
    clientX: 100,
    clientY: 100,
    pointerId: 1,
    preventDefault() {},
    stopPropagation() {},
  });
  handle.listeners.pointermove({ clientX: 120, clientY: 110, preventDefault() {} });
  handle.listeners.pointerup({});
  api.showField(field, [dragMatch], {});
  assert.equal(api.fieldState(field).dragOffset.x, 20);
  assert.equal(api.fieldState(field).dragOffset.y, 10);
});

test("badge leaves room for the native resize grip on resizable fields", () => {
  const { api, field } = loadPanelHarness({ resize: "both" });
  const pos = api.badgePosition(field);
  // Badge edge stops 20px short of the field corner grip zone.
  assert.equal(pos.left, 400 - 26 - 20);
  assert.equal(pos.top, 180 - 26);
});

test("badge treats textareas with automatic resize as resizable", () => {
  const { api, field } = loadPanelHarness({ resize: "auto" });
  const pos = api.badgePosition(field);
  assert.equal(pos.left, 400 - 26 - 20);
});

test("badge stays corner-flush on fixed fields", () => {
  const { api, field } = loadPanelHarness({ resize: "none" });
  const pos = api.badgePosition(field);
  assert.equal(pos.left, 400 - 26);
  assert.equal(pos.top, 180 - 26);
});

function panelFirstRow(api, field) {
  return api.fieldState(field).panelEl.children[1].children[0];
}

test("grammar rows render a suggestion diff box", () => {
  const { api, field } = loadPanelHarness();
  api.showField(
    field,
    [
      {
        offset: 0,
        length: 3,
        message: "Possible typo",
        replacements: ["The"],
        original: "teh",
      },
    ],
    {},
  );
  const row = panelFirstRow(api, field);
  assert.ok(String(row.className || "").includes("row"));
  const box = row.children[0].children.find((child) =>
    String(child.className || "").includes("suggestion-box"),
  );
  assert.ok(box);
  const strike = box.children.find((child) =>
    String(child.className || "").includes("strike"),
  );
  const fix = box.children.find((child) =>
    String(child.className || "").includes("fix"),
  );
  assert.equal(strike.textContent, "teh");
  assert.equal(fix.textContent, "The");
});

test("rows without an original show the fix alone", () => {
  const { api, field } = loadPanelHarness();
  api.showField(
    field,
    [{ offset: 0, length: 3, message: "Possible typo", replacements: ["The"] }],
    {},
  );
  const row = panelFirstRow(api, field);
  const box = row.children[0].children.find((child) =>
    String(child.className || "").includes("suggestion-box"),
  );
  assert.ok(box);
  assert.ok(
    !box.children.some((child) =>
      String(child.className || "").includes("strike"),
    ),
  );
  const fix = box.children.find((child) =>
    String(child.className || "").includes("fix"),
  );
  assert.equal(fix.textContent, "The");
});

test("panel rows use a uniform amber ring, not a side rail", () => {
  const source = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "..", "shared", "suggestions.js"),
    "utf-8",
  );
  assert.ok(!source.includes("fbf3db"));
  assert.ok(!source.includes("border-left:3px"));
  assert.ok(source.includes("dbb961"));
  assert.ok(source.includes(".suggestion-box"));
});

function loadTooltipHarness({
  innerWidth = 900,
  innerHeight = 600,
  tipRectHeight = 160,
  tipOffsetHeight = 160,
  elementFromPoint = null,
} = {}) {
  const documentListeners = new Map();
  const measurementSnapshots = [];
  const roots = [];

  const makeElement = (tag) => {
    const el = {
      tagName: tag.toUpperCase(),
      className: "",
      classList: {
        classes: new Set(),
        add(...classes) {
          classes.forEach((name) => this.classes.add(name));
        },
        remove(...classes) {
          classes.forEach((name) => this.classes.delete(name));
        },
        toggle(name, value) {
          if (value) this.classes.add(name);
          else this.classes.delete(name);
        },
        contains(name) {
          return this.classes.has(name);
        },
      },
      style: {},
      children: [],
      hidden: false,
      textContent: "",
      title: "",
      listeners: {},
      replaceCount: 0,
      onmouseenter: null,
      onmouseleave: null,
      get offsetHeight() {
        return el.className === "tooltip" ? tipOffsetHeight : 100;
      },
      getBoundingClientRect() {
        if (el.className === "tooltip") {
          measurementSnapshots.push({
            left: el.style.left,
            top: el.style.top,
            maxHeight: el.style.maxHeight,
            overflowY: el.style.overflowY,
            hidden: el.hidden,
            childCount: el.children.length,
          });
          return {
            top: Number.parseFloat(el.style.top) || 0,
            left: Number.parseFloat(el.style.left) || 0,
            width: 288,
            height: tipRectHeight,
          };
        }
        return { top: 0, left: 0, width: 100, height: 26 };
      },
      contains(target) {
        if (target === el) return true;
        return el.children.some((child) => child?.contains?.(target));
      },
      appendChild(child) {
        el.children.push(child);
        return child;
      },
      replaceChildren(...nodes) {
        el.replaceCount += 1;
        el.children = nodes;
      },
      addEventListener(type, handler) {
        el.listeners[type] = handler;
      },
      removeEventListener(type) {
        delete el.listeners[type];
      },
      setAttribute() {},
      remove() {},
      attachShadow() {
        const root = {
          host: el,
          children: [],
          appendChild(child) {
            root.children.push(child);
            return child;
          },
          elementFromPoint(x, y) {
            return typeof elementFromPoint === "function"
              ? elementFromPoint(x, y, root)
              : null;
          },
        };
        roots.push(root);
        return root;
      },
    };
    return el;
  };

  const sandbox = {
    document: {
      documentElement: { appendChild() {} },
      createElement: makeElement,
      addEventListener(type, handler, capture) {
        documentListeners.set(type, { handler, capture: Boolean(capture) });
      },
      removeEventListener(type, handler) {
        const entry = documentListeners.get(type);
        if (entry && entry.handler === handler) {
          documentListeners.delete(type);
        }
      },
    },
    window: {
      innerWidth,
      innerHeight,
      addEventListener() {},
      removeEventListener() {},
      setTimeout,
      clearTimeout,
    },
    setTimeout,
    clearTimeout,
    globalThis: {},
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(statusSource, sandbox);
  vm.runInContext(source, sandbox);

  const field = {
    tagName: "TEXTAREA",
    getBoundingClientRect: () => ({
      top: 400,
      bottom: 560,
      left: 40,
      right: 500,
      height: 160,
    }),
    addEventListener() {},
    removeEventListener() {},
  };

  return {
    api: sandbox.__lexiconSuggestions,
    field,
    documentListeners,
    measurementSnapshots,
    roots,
  };
}

function firstTooltipChip(tip) {
  const chips = tip.children.find((child) => child.className === "chips");
  return chips?.children?.[0] || null;
}

test("tooltipPosition keeps below when it fits and flips above using measured height", () => {
  const { api } = loadTooltipHarness({ innerWidth: 900, innerHeight: 600 });

  const below = api.tooltipPosition({ left: 100, top: 200, bottom: 217 }, 160);
  assert.equal(below.left, 100);
  assert.equal(below.top, 223);
  assert.equal(below.maxHeight, null);

  const flipShort = api.tooltipPosition({ left: 100, top: 480, bottom: 497 }, 108);
  assert.equal(flipShort.top, 366);
  assert.ok(flipShort.top + 108 <= 480 - 6);
  assert.ok(flipShort.top >= 8);
  assert.equal(flipShort.maxHeight, null);

  const flipTall = api.tooltipPosition({ left: 100, top: 522, bottom: 539 }, 160);
  assert.equal(flipTall.top, 356);
  assert.ok(flipTall.top + 160 <= 522 - 6);
  assert.ok(flipTall.top >= 8);
  assert.equal(flipTall.maxHeight, null);
});

test("tooltipPosition clamps to the taller viewport side with maxHeight when neither side fits", () => {
  const { api } = loadTooltipHarness({ innerWidth: 900, innerHeight: 200 });

  const above = api.tooltipPosition({ left: 50, top: 100, bottom: 117 }, 160);
  assert.equal(above.top, 8);
  assert.equal(above.maxHeight, 86);
  assert.ok(above.top + above.maxHeight <= 100 - 6);

  const below = api.tooltipPosition({ left: 50, top: 90, bottom: 107 }, 160);
  assert.equal(below.top, 113);
  assert.equal(below.maxHeight, 79);
  assert.ok(below.top + below.maxHeight <= 200 - 8);
});

test("showFieldMatchTooltip resets stale position and height caps before measuring", () => {
  const match = {
    offset: 0,
    length: 6,
    message: "Spelling issue",
    replacements: ["one", "two", "three", "four"],
  };

  const normal = loadTooltipHarness({
    innerWidth: 900,
    innerHeight: 600,
    tipRectHeight: 159.67,
    tipOffsetHeight: 160,
  });
  normal.api.showField(normal.field, [match]);
  const tip = normal.api.fieldState(normal.field).tooltipEl;
  tip.style.left = "880px";
  tip.style.top = "590px";
  tip.style.maxHeight = "60px";
  tip.style.overflowY = "auto";
  normal.api.showFieldMatchTooltip(normal.field, match, {
    left: 750,
    top: 522,
    bottom: 539,
  });
  assert.equal(normal.measurementSnapshots.length, 1);
  assert.equal(normal.measurementSnapshots[0].left, "604px");
  assert.equal(normal.measurementSnapshots[0].top, "0px");
  assert.equal(normal.measurementSnapshots[0].maxHeight, "");
  assert.equal(normal.measurementSnapshots[0].overflowY, "");
  assert.equal(normal.measurementSnapshots[0].hidden, false);
  assert.ok(normal.measurementSnapshots[0].childCount > 0);
  assert.equal(tip.style.left, "604px");
  assert.equal(tip.style.top, "356px");
  assert.equal(tip.style.maxHeight, "");
  assert.equal(tip.style.overflowY, "");

  const tight = loadTooltipHarness({
    innerWidth: 900,
    innerHeight: 200,
    tipRectHeight: 160,
    tipOffsetHeight: 160,
  });
  tight.api.showField(tight.field, [match]);
  tight.api.showFieldMatchTooltip(tight.field, match, {
    left: 50,
    top: 100,
    bottom: 117,
  });
  const tightTip = tight.api.fieldState(tight.field).tooltipEl;
  assert.equal(tightTip.style.top, "8px");
  assert.equal(tightTip.style.maxHeight, "86px");
  assert.equal(tightTip.style.overflowY, "auto");
});

test("showMatchTooltip resets stale position and height caps before measuring", () => {
  const match = {
    offset: 0,
    length: 6,
    message: "Spelling issue",
    replacements: ["one", "two", "three", "four"],
  };
  const h = loadTooltipHarness({
    innerWidth: 900,
    innerHeight: 600,
    tipRectHeight: 159.67,
    tipOffsetHeight: 160,
  });
  h.api.show(h.field, [match]);
  const tip = h.api.state().tooltipEl;
  tip.style.left = "880px";
  tip.style.top = "590px";
  tip.style.maxHeight = "60px";
  tip.style.overflowY = "auto";
  h.api.showMatchTooltip(match, { left: 750, top: 522, bottom: 539 });
  assert.equal(h.measurementSnapshots[0].left, "604px");
  assert.equal(h.measurementSnapshots[0].top, "0px");
  assert.equal(h.measurementSnapshots[0].maxHeight, "");
  assert.equal(h.measurementSnapshots[0].overflowY, "");
  assert.equal(tip.style.top, "356px");
});

test("showFieldMatchTooltip preserves DOM nodes when re-triggered for the same match", () => {
  const match = {
    offset: 0,
    length: 6,
    message: "Spelling issue",
    replacements: ["fixed"],
  };
  const h = loadTooltipHarness();
  h.api.showField(h.field, [match]);
  const state = h.api.fieldState(h.field);
  const rect = { left: 100, top: 200, bottom: 217 };

  h.api.showFieldMatchTooltip(h.field, match, rect, { pinned: false });
  const chip = firstTooltipChip(state.tooltipEl);
  const replaceCount = state.tooltipEl.replaceCount;
  assert.ok(chip);
  assert.equal(h.documentListeners.has("mousedown"), false);

  h.api.showFieldMatchTooltip(h.field, match, rect, { pinned: false });
  assert.equal(state.tooltipEl.replaceCount, replaceCount);
  assert.equal(firstTooltipChip(state.tooltipEl), chip);

  h.api.showFieldMatchTooltip(h.field, match, rect, { pinned: true });
  assert.equal(state.tooltipEl.replaceCount, replaceCount);
  assert.equal(firstTooltipChip(state.tooltipEl), chip);
  assert.equal(state.tooltipPinned, true);
  assert.equal(h.documentListeners.has("mousedown"), true);

  h.api.showFieldMatchTooltip(h.field, match, rect, { pinned: true });
  assert.equal(state.tooltipEl.replaceCount, replaceCount);
  assert.equal(firstTooltipChip(state.tooltipEl), chip);

  h.api.showFieldMatchTooltip(h.field, match, rect, { pinned: false });
  assert.equal(state.tooltipEl.replaceCount, replaceCount);
  assert.equal(state.tooltipPinned, true);
});

test("showMatchTooltip preserves DOM nodes when re-triggered for the same match", () => {
  const match = {
    offset: 0,
    length: 6,
    message: "Spelling issue",
    replacements: ["fixed"],
  };
  const h = loadTooltipHarness();
  h.api.show(h.field, [match]);
  const tip = h.api.state().tooltipEl;
  const rect = { left: 100, top: 200, bottom: 217 };

  h.api.showMatchTooltip(match, rect, { pinned: false });
  const chip = firstTooltipChip(tip);
  const replaceCount = tip.replaceCount;
  assert.ok(chip);

  h.api.showMatchTooltip(match, rect, { pinned: false });
  assert.equal(tip.replaceCount, replaceCount);
  assert.equal(firstTooltipChip(tip), chip);

  h.api.showMatchTooltip(match, rect, { pinned: true });
  assert.equal(tip.replaceCount, replaceCount);
  assert.equal(firstTooltipChip(tip), chip);
  assert.equal(h.documentListeners.has("mousedown"), true);

  h.api.showMatchTooltip(match, rect, { pinned: true });
  assert.equal(tip.replaceCount, replaceCount);
  assert.equal(firstTooltipChip(tip), chip);
});

test("pinned multi-field tooltip ignores closed-shadow mousedown inside tooltip or badge", () => {
  let hitNode = null;
  const h = loadTooltipHarness({ elementFromPoint: () => hitNode });
  const match = {
    offset: 0,
    length: 6,
    message: "Spelling issue",
    replacements: ["fixed"],
  };
  h.api.showField(h.field, [match]);
  const state = h.api.fieldState(h.field);
  const rect = { left: 100, top: 200, bottom: 217 };

  h.api.showFieldMatchTooltip(h.field, match, rect, { pinned: true });
  const chip = firstTooltipChip(state.tooltipEl);
  const outside = h.documentListeners.get("mousedown").handler;

  hitNode = chip;
  outside({ target: state.host, composedPath: () => [state.host], clientX: 120, clientY: 230 });
  assert.equal(state.tooltipEl.hidden, false);

  hitNode = state.badgeEl;
  outside({ target: state.host, composedPath: () => [state.host], clientX: 460, clientY: 540 });
  assert.equal(state.tooltipEl.hidden, false);

  hitNode = state.panelEl;
  outside({ target: state.host, composedPath: () => [state.host], clientX: 300, clientY: 300 });
  assert.equal(state.tooltipEl.hidden, true);

  h.api.showFieldMatchTooltip(h.field, match, rect, { pinned: true });
  hitNode = null;
  h.documentListeners.get("mousedown").handler({
    target: state.host,
    composedPath: () => [state.host],
    clientX: 120,
    clientY: 230,
  });
  assert.equal(state.tooltipEl.hidden, true);

  h.api.showFieldMatchTooltip(h.field, match, rect, { pinned: true });
  const pageEl = { tagName: "DIV" };
  h.documentListeners.get("mousedown").handler({
    target: pageEl,
    composedPath: () => [pageEl],
    clientX: 10,
    clientY: 10,
  });
  assert.equal(state.tooltipEl.hidden, true);
});

test("pinned legacy tooltip ignores closed-shadow mousedown inside tooltip or badge", () => {
  let hitNode = null;
  const h = loadTooltipHarness({ elementFromPoint: () => hitNode });
  const match = {
    offset: 0,
    length: 6,
    message: "Spelling issue",
    replacements: ["fixed"],
  };
  h.api.show(h.field, [match]);
  const state = h.api.state();
  const rect = { left: 100, top: 200, bottom: 217 };

  h.api.showMatchTooltip(match, rect, { pinned: true });
  const chip = firstTooltipChip(state.tooltipEl);
  const outside = h.documentListeners.get("mousedown").handler;

  hitNode = chip;
  outside({ target: state.host, composedPath: () => [state.host], clientX: 120, clientY: 230 });
  assert.equal(state.tooltipEl.hidden, false);

  hitNode = state.badgeEl;
  outside({ target: state.host, composedPath: () => [state.host], clientX: 460, clientY: 540 });
  assert.equal(state.tooltipEl.hidden, false);

  hitNode = state.panelEl;
  outside({ target: state.host, composedPath: () => [state.host], clientX: 300, clientY: 300 });
  assert.equal(state.tooltipEl.hidden, true);
});

test("isSuggestionUiFocus matches both fieldHost and legacy state.host", () => {
  const h = loadTooltipHarness();
  const match = {
    offset: 0,
    length: 6,
    message: "Spelling issue",
    replacements: ["fixed"],
  };
  h.api.showField(h.field, [match]);
  const multiHost = h.api.fieldState(h.field).host;
  assert.equal(h.api.isSuggestionUiFocus({ target: multiHost }), true);
  assert.equal(
    h.api.isSuggestionUiFocus({ target: {}, composedPath: () => [multiHost] }),
    true,
  );

  h.api.show(h.field, [match]);
  const legacyHost = h.api.state().host;
  assert.equal(h.api.isSuggestionUiFocus({ target: legacyHost }), true);
  assert.equal(
    h.api.isSuggestionUiFocus({ target: {}, composedPath: () => [legacyHost] }),
    true,
  );
  assert.equal(
    h.api.isSuggestionUiFocus({ target: {}, composedPath: () => [] }),
    false,
  );
});

test("same-match tooltip repositions when anchor rect or viewport changes and skips reflow when unchanged", () => {
  const match = {
    offset: 0,
    length: 6,
    message: "Spelling issue",
    replacements: ["fixed"],
  };

  const multi = loadTooltipHarness({ innerWidth: 900, innerHeight: 600 });
  multi.api.showField(multi.field, [match]);
  const multiState = multi.api.fieldState(multi.field);
  const rect1 = { left: 100, top: 200, right: 160, bottom: 217 };

  multi.api.showFieldMatchTooltip(multi.field, match, rect1, { pinned: false });
  const chip = firstTooltipChip(multiState.tooltipEl);
  const replaceCount = multiState.tooltipEl.replaceCount;
  assert.equal(multi.measurementSnapshots.length, 1);
  assert.equal(multiState.tooltipEl.style.top, "223px");

  // Unchanged rect + viewport skips re-measurement.
  multi.api.showFieldMatchTooltip(multi.field, match, { ...rect1 }, { pinned: false });
  assert.equal(multi.measurementSnapshots.length, 1);
  assert.equal(multiState.tooltipEl.replaceCount, replaceCount);
  assert.equal(firstTooltipChip(multiState.tooltipEl), chip);

  // Scrolled anchor rect repositions without rebuilding DOM.
  const rect2 = { left: 100, top: 80, right: 160, bottom: 97 };
  multi.api.showFieldMatchTooltip(multi.field, match, rect2, { pinned: false });
  assert.equal(multi.measurementSnapshots.length, 2);
  assert.equal(multiState.tooltipEl.replaceCount, replaceCount);
  assert.equal(firstTooltipChip(multiState.tooltipEl), chip);
  assert.equal(multiState.tooltipEl.style.top, "103px");

  // Legacy single-field path behaves identically on anchor rect change.
  const legacy = loadTooltipHarness({ innerWidth: 900, innerHeight: 600 });
  legacy.api.show(legacy.field, [match]);
  const legacyTip = legacy.api.state().tooltipEl;
  legacy.api.showMatchTooltip(match, rect1, { pinned: false });
  const legacyChip = firstTooltipChip(legacyTip);
  const legacyReplaces = legacyTip.replaceCount;
  assert.equal(legacy.measurementSnapshots.length, 1);
  assert.equal(legacyTip.style.top, "223px");

  legacy.api.showMatchTooltip(match, { ...rect1 }, { pinned: false });
  assert.equal(legacy.measurementSnapshots.length, 1);

  legacy.api.showMatchTooltip(match, rect2, { pinned: false });
  assert.equal(legacy.measurementSnapshots.length, 2);
  assert.equal(legacyTip.replaceCount, legacyReplaces);
  assert.equal(firstTooltipChip(legacyTip), legacyChip);
  assert.equal(legacyTip.style.top, "103px");
});

test("same-match tooltip repositions when viewport size changes", () => {
  const match = {
    offset: 0,
    length: 6,
    message: "Spelling issue",
    replacements: ["fixed"],
  };
  const windowObj = {
    innerWidth: 900,
    innerHeight: 600,
    addEventListener() {},
    removeEventListener() {},
    setTimeout,
    clearTimeout,
  };
  const sandbox = {
    document: {
      documentElement: { appendChild() {} },
      createElement(tag) {
        const el = {
          tagName: tag.toUpperCase(),
          className: "",
          classList: {
            classes: new Set(),
            add(...classes) { classes.forEach((n) => this.classes.add(n)); },
            remove(...classes) { classes.forEach((n) => this.classes.delete(n)); },
            toggle(n, v) { if (v) this.classes.add(n); else this.classes.delete(n); },
            contains(n) { return this.classes.has(n); },
          },
          style: {},
          children: [],
          hidden: false,
          textContent: "",
          title: "",
          scrollTop: 0,
          offsetHeight: 160,
          onmouseenter: null,
          onmouseleave: null,
          getBoundingClientRect() {
            return { top: 0, left: 0, width: 288, height: 160 };
          },
          contains(target) {
            return target === el || el.children.some((c) => c?.contains?.(target));
          },
          appendChild(child) { el.children.push(child); return child; },
          replaceChildren(...nodes) { el.children = nodes; },
          addEventListener() {},
          removeEventListener() {},
          setAttribute() {},
          remove() {},
          attachShadow() {
            return { children: [], appendChild(c) { this.children.push(c); return c; } };
          },
        };
        return el;
      },
      addEventListener() {},
      removeEventListener() {},
    },
    window: windowObj,
    setTimeout,
    clearTimeout,
    globalThis: {},
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(statusSource, sandbox);
  vm.runInContext(source, sandbox);
  const api = sandbox.__lexiconSuggestions;
  const field = {
    tagName: "TEXTAREA",
    getBoundingClientRect: () => ({ top: 200, bottom: 500, left: 40, right: 500, height: 300 }),
    addEventListener() {},
    removeEventListener() {},
  };
  const rect = { left: 100, top: 300, right: 160, bottom: 317 };

  api.showField(field, [match]);
  api.showFieldMatchTooltip(field, match, rect, { pinned: false });
  const tip = api.fieldState(field).tooltipEl;
  assert.equal(tip.style.top, "323px");

  // Shrink viewport height so tooltip must flip above.
  windowObj.innerHeight = 400;
  api.showFieldMatchTooltip(field, match, rect, { pinned: false });
  assert.equal(tip.style.top, "134px");
});

test("rendering a new match resets tooltip scrollTop to 0", () => {
  const match1 = { offset: 0, length: 3, message: "First", replacements: ["one"] };
  const match2 = { offset: 5, length: 3, message: "Second", replacements: ["two"] };
  const rect = { left: 100, top: 200, right: 160, bottom: 217 };

  const multi = loadTooltipHarness();
  multi.api.showField(multi.field, [match1, match2]);
  const multiTip = multi.api.fieldState(multi.field).tooltipEl;
  multi.api.showFieldMatchTooltip(multi.field, match1, rect);
  multiTip.scrollTop = 48;
  multi.api.showFieldMatchTooltip(multi.field, match2, rect);
  assert.equal(multiTip.scrollTop, 0);

  const legacy = loadTooltipHarness();
  legacy.api.show(legacy.field, [match1, match2]);
  const legacyTip = legacy.api.state().tooltipEl;
  legacy.api.showMatchTooltip(match1, rect);
  legacyTip.scrollTop = 48;
  legacy.api.showMatchTooltip(match2, rect);
  assert.equal(legacyTip.scrollTop, 0);
});

test("isInsideTooltipOrBadge guards elementFromPoint against non-finite coordinates", () => {
  let calls = 0;
  const h = loadTooltipHarness({
    elementFromPoint: () => {
      calls += 1;
      return h.api.fieldState(h.field).tooltipEl;
    },
  });
  const match = { offset: 0, length: 6, message: "Issue", replacements: ["fix"] };
  h.api.showField(h.field, [match]);
  const state = h.api.fieldState(h.field);
  const rect = { left: 100, top: 200, right: 160, bottom: 217 };

  for (const coords of [
    { clientX: NaN, clientY: 230 },
    { clientX: 120, clientY: Infinity },
    { clientX: undefined, clientY: 230 },
  ]) {
    h.api.showFieldMatchTooltip(h.field, match, rect, { pinned: true });
    h.documentListeners.get("mousedown").handler({
      target: state.host,
      composedPath: () => [state.host],
      ...coords,
    });
    assert.equal(state.tooltipEl.hidden, true);
  }
  assert.equal(calls, 0);
});

test("overlay hosts disable pointer events while interactive elements opt back in", () => {
  const h = loadTooltipHarness();
  const match = { offset: 0, length: 6, message: "Issue", replacements: ["fix"] };
  h.api.showField(h.field, [match]);
  const multiHost = h.api.fieldState(h.field).host;
  assert.equal(multiHost.style.pointerEvents, "none");

  h.api.show(h.field, [match]);
  const legacyHost = h.api.state().host;
  assert.equal(legacyHost.style.pointerEvents, "none");

  const css = h.roots[0].children[0].textContent;
  for (const selector of [".badge{", ".badge-group{", ".panel{", ".tooltip{"]) {
    const start = css.indexOf(selector);
    assert.ok(start >= 0, `missing rule for ${selector}`);
    const end = css.indexOf("}", start);
    assert.ok(
      css.slice(start, end).includes("pointer-events:auto"),
      `${selector} must declare pointer-events:auto`,
    );
  }
});

