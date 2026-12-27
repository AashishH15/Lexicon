// Tests for squiggle navigation.

import test from "node:test";
import assert from "node:assert/strict";

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const source = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "..", "shared", "squiggle.js"),
  "utf-8",
);

function loadSquiggle({
  spanRect = null,
  scrollX = 0,
  scrollY = 0,
  clientRects = null,
  suggestionsApi = null,
} = {}) {
  let layer = null;
  const mirrors = [];
  const documentListeners = new Map();
  const makeElement = (tagName) => ({
    tagName: tagName.toUpperCase(),
    style: {},
    offsetWidth: 0,
    classList: {
      classes: new Set(),
      add(...names) {
        names.forEach((name) => this.classes.add(name));
      },
      remove(...names) {
        names.forEach((name) => this.classes.delete(name));
      },
      contains(name) {
        return this.classes.has(name);
      },
    },
    children: [],
    appendChild(child) {
      this.children.push(child);
      return child;
    },
    replaceChildren(...children) {
      this.children = children;
    },
    remove() {},
    addEventListener() {},
    removeEventListener() {},
    getBoundingClientRect() {
      return (
        spanRect || {
          top: 0,
          bottom: 12,
          left: 0,
          right: 20,
          width: 20,
          height: 12,
        }
      );
    },
  });

  let rangeIndex = 0;
  const sandbox = {
    document: {
      documentElement: {
        appendChild(element) {
          if (element.id === "lexicon-squiggle-layer") layer = element;
          if (String(element.id || "").startsWith("lexicon-squiggle-mirror")) {
            mirrors.push(element);
          }
        },
      },
      getElementById() {
        return null;
      },
      createElement: makeElement,
      createTextNode(text) {
        return { textContent: text };
      },
      createRange() {
        const idx = rangeIndex++;
        return {
          setStart() {},
          setEnd() {},
          getClientRects() {
            if (typeof clientRects === "function") return clientRects(idx);
            return [
              {
                top: 0,
                bottom: 12,
                left: 0,
                right: 20,
                width: 20,
                height: 12,
              },
            ];
          },
        };
      },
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
      addEventListener() {},
      removeEventListener() {},
      scrollX,
      scrollY,
    },
    getComputedStyle() {
      return {
        fontSize: "16px",
        fontFamily: "sans-serif",
        fontStyle: "normal",
        fontWeight: "400",
        letterSpacing: "normal",
        lineHeight: "20px",
        whiteSpace: "pre-wrap",
        overflowWrap: "break-word",
        wordBreak: "normal",
        paddingTop: "0px",
        paddingRight: "0px",
        paddingBottom: "0px",
        paddingLeft: "0px",
        borderTopWidth: "0px",
        borderRightWidth: "0px",
        borderBottomWidth: "0px",
        borderLeftWidth: "0px",
      };
    },
    requestAnimationFrame(callback) {
      callback();
    },
    setTimeout,
    clearTimeout,
    globalThis: {},
  };
  sandbox.globalThis = sandbox;
  if (suggestionsApi) sandbox.__lexiconSuggestions = suggestionsApi;
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox);
  sandbox.__lexiconSquiggle.__testLayer = () => layer;
  sandbox.__lexiconSquiggle.__testMirrors = () => mirrors;
  sandbox.__lexiconSquiggle.__testFireDocumentEvent = (type, event) => {
    const entry = documentListeners.get(type);
    assert.ok(entry, `missing document listener for ${type}`);
    assert.equal(entry.capture, true);
    entry.handler(event);
  };
  return sandbox.__lexiconSquiggle;
}

test("scrollToMatch scrolls a contenteditable issue into view", () => {
  const api = loadSquiggle();
  const scrollCalls = [];
  const issueElement = {
    nodeType: 1,
    scrollIntoView(options) {
      scrollCalls.push(options);
    },
  };
  const textNode = {
    nodeType: 3,
    parentElement: issueElement,
  };
  const field = {
    tagName: "DIV",
    scrollIntoView() {
      throw new Error("the issue element should be the scroll target");
    },
  };

  api.applyFieldSquiggles(
    field,
    [
      {
        startNode: textNode,
        startOffset: 0,
        endNode: textNode,
        endOffset: 3,
      },
    ],
    "teh",
  );

  assert.equal(api.scrollToMatch(field, 0), true);
  assert.equal(scrollCalls.length, 1);
  assert.equal(scrollCalls[0].block, "center");
  assert.equal(scrollCalls[0].inline, "nearest");
});

test("scrollToMatch adjusts a textarea's internal scroll position", () => {
  const api = loadSquiggle({
    spanRect: {
      top: 180,
      bottom: 196,
      left: 0,
      right: 20,
      width: 20,
      height: 16,
    },
  });
  const field = {
    tagName: "TEXTAREA",
    value: "first line\nsecond line",
    offsetWidth: 240,
    clientWidth: 240,
    clientHeight: 60,
    scrollTop: 0,
    getBoundingClientRect: () => ({
      top: 100,
      bottom: 160,
      left: 20,
      right: 260,
      width: 240,
      height: 60,
    }),
    addEventListener() {},
    removeEventListener() {},
  };

  api.applyFieldSquiggles(
    field,
    [{ start: 11, end: 15 }],
    field.value,
  );

  assert.equal(api.scrollToMatch(field, 0), true);
  assert.equal(field.scrollTop, 40);
});

test("scrollToMatch can briefly flash the matching squiggle", () => {
  const api = loadSquiggle();
  const issueElement = {
    nodeType: 1,
    scrollIntoView() {},
  };
  const textNode = {
    nodeType: 3,
    parentElement: issueElement,
  };
  const field = {
    tagName: "DIV",
  };

  api.applyFieldSquiggles(
    field,
    [
      {
        startNode: textNode,
        startOffset: 0,
        endNode: textNode,
        endOffset: 3,
      },
    ],
    "teh",
  );

  assert.equal(api.scrollToMatch(field, 0, { flash: true }), true);
  assert.equal(
    api.__testLayer().children[0].classList.contains(
      "lexicon-squiggle-flash",
    ),
    true,
  );
});

function textareaField(overrides = {}) {
  return {
    tagName: "TEXTAREA",
    value: "teh teh",
    offsetWidth: 240,
    clientWidth: 240,
    clientHeight: 60,
    scrollTop: 0,
    scrollLeft: 0,
    getBoundingClientRect: () => ({
      top: 100,
      bottom: 160,
      left: 20,
      right: 260,
      width: 240,
      height: 60,
    }),
    addEventListener() {},
    removeEventListener() {},
    ...overrides,
  };
}

test("textarea mirror compensates page scroll", () => {
  const api = loadSquiggle({ scrollX: 30, scrollY: 400 });
  api.applyFieldSquiggles(textareaField(), [{ start: 0, end: 3 }], "teh teh");
  const mirrors = api.__testMirrors();
  assert.equal(mirrors.length, 1);
  assert.equal(mirrors[0].style.left, "50px");
  assert.equal(mirrors[0].style.top, "500px");
});

test("textarea mirror compensates field scroll", () => {
  const api = loadSquiggle();
  api.applyFieldSquiggles(
    textareaField({ scrollTop: 40, scrollLeft: 12 }),
    [{ start: 0, end: 3 }],
    "teh teh",
  );
  const mirrors = api.__testMirrors();
  assert.equal(mirrors.length, 1);
  assert.equal(mirrors[0].style.left, "8px");
  assert.equal(mirrors[0].style.top, "60px");
});

test("legacy pointer listeners ignore events targeting suggestion UI", () => {
  const calls = [];
  const api = loadSquiggle({
    suggestionsApi: {
      isSuggestionUiFocus: (event) => Boolean(event.__inUi),
    },
  });
  const textNode = { nodeType: 3, parentElement: { nodeType: 1 } };
  api.applySquiggles(
    { tagName: "DIV" },
    [{ startNode: textNode, startOffset: 0, endNode: textNode, endOffset: 3 }],
    "teh",
    {
      onActivate: (index, _rect, meta) => calls.push({ index, pinned: meta.pinned }),
    },
  );

  api.__testFireDocumentEvent("mousemove", { clientX: 10, clientY: 6, __inUi: true });
  api.__testFireDocumentEvent("mousedown", { clientX: 10, clientY: 6, __inUi: true });
  assert.equal(calls.length, 0);

  api.__testFireDocumentEvent("mousemove", { clientX: 10, clientY: 6, __inUi: false });
  assert.deepEqual(calls, [{ index: 0, pinned: false }]);

  api.__testFireDocumentEvent("mousedown", { clientX: 10, clientY: 6, __inUi: true });
  assert.equal(calls.length, 1);

  api.__testFireDocumentEvent("mousedown", { clientX: 10, clientY: 6, __inUi: false });
  assert.deepEqual(calls, [
    { index: 0, pinned: false },
    { index: 0, pinned: true },
  ]);
});

test("multi-field pointer listeners ignore events targeting suggestion UI", () => {
  const activated = [];
  let deactivated = 0;
  const rects = [
    [{ top: 0, bottom: 12, left: 0, right: 20, width: 20, height: 12 }],
    [{ top: 14, bottom: 26, left: 0, right: 20, width: 20, height: 12 }],
  ];
  const api = loadSquiggle({
    clientRects: (idx) => rects[idx] || [],
    suggestionsApi: {
      isSuggestionUiFocus: (event) => Boolean(event.__inUi),
    },
  });
  const textNode = { nodeType: 3, parentElement: { nodeType: 1 } };
  api.applyFieldSquiggles(
    { tagName: "DIV" },
    [
      { startNode: textNode, startOffset: 0, endNode: textNode, endOffset: 3 },
      { startNode: textNode, startOffset: 4, endNode: textNode, endOffset: 7 },
    ],
    "teh teh",
    {
      onActivate: (index, _rect, meta) => activated.push({ index, pinned: meta.pinned }),
      onDeactivate: () => {
        deactivated += 1;
      },
    },
  );

  api.__testFireDocumentEvent("mousemove", { clientX: 10, clientY: 6, __inUi: false });
  assert.deepEqual(activated, [{ index: 0, pinned: false }]);

  api.__testFireDocumentEvent("mousemove", { clientX: 10, clientY: 20, __inUi: true });
  api.__testFireDocumentEvent("mousemove", { clientX: 500, clientY: 500, __inUi: true });
  api.__testFireDocumentEvent("mousedown", { clientX: 10, clientY: 20, __inUi: true });
  assert.equal(activated.length, 1);
  assert.equal(deactivated, 0);

  api.__testFireDocumentEvent("mousedown", { clientX: 10, clientY: 20, __inUi: false });
  assert.equal(deactivated, 1);
  assert.deepEqual(activated, [
    { index: 0, pinned: false },
    { index: 1, pinned: true },
  ]);
});

test("pointer listeners still activate when __lexiconSuggestions is absent", () => {
  const calls = [];
  const api = loadSquiggle();
  const textNode = { nodeType: 3, parentElement: { nodeType: 1 } };
  api.applyFieldSquiggles(
    { tagName: "DIV" },
    [{ startNode: textNode, startOffset: 0, endNode: textNode, endOffset: 3 }],
    "teh",
    {
      onActivate: (index, _rect, meta) => calls.push({ index, pinned: meta.pinned }),
    },
  );

  api.__testFireDocumentEvent("mousemove", { clientX: 10, clientY: 6 });
  api.__testFireDocumentEvent("mousedown", { clientX: 10, clientY: 6 });
  assert.deepEqual(calls, [
    { index: 0, pinned: false },
    { index: 0, pinned: true },
  ]);
});

function inputField(overrides = {}) {
  const listeners = new Map();
  return {
    tagName: "INPUT",
    value: "Opening errror and trailing errror",
    offsetWidth: 260,
    clientWidth: 258,
    clientHeight: 36,
    scrollTop: 0,
    scrollLeft: 0,
    listeners,
    getBoundingClientRect: () => ({
      top: 100,
      bottom: 138,
      left: 20,
      right: 280,
      width: 260,
      height: 38,
    }),
    addEventListener(type, handler) {
      listeners.set(type, handler);
    },
    removeEventListener(type) {
      listeners.delete(type);
    },
    ...overrides,
  };
}

test("single-line input mirror uses white-space pre, no wrap, and inner-height lineHeight", () => {
  const api = loadSquiggle({
    spanRect: { top: 108, bottom: 126, left: 60, right: 110, width: 50, height: 18 },
  });
  const field = inputField({ clientHeight: 36 });
  api.applyFieldSquiggles(field, [{ start: 8, end: 14 }], field.value);
  const [mirror] = api.__testMirrors();
  assert.ok(mirror);
  assert.equal(mirror.style.whiteSpace, "pre");
  assert.equal(mirror.style.overflowWrap, "normal");
  assert.equal(mirror.style.wordBreak, "normal");
  assert.equal(mirror.style.lineHeight, "36px");
  assert.equal(mirror.style.boxSizing, "border-box");
  assert.equal(mirror.style.borderStyle, "solid");
  assert.equal(mirror.style.width, "260px");
  // Listeners for scroll + input + keyup + mouseup must bind and clean up.
  for (const type of ["scroll", "input", "keyup", "mouseup"]) {
    assert.equal(field.listeners.has(type), true, `missing ${type} listener`);
  }
  api.clearFieldSquiggles(field);
  for (const type of ["scroll", "input", "keyup", "mouseup"]) {
    assert.equal(field.listeners.has(type), false, `leaked ${type} listener`);
  }
});

test("single-line input clips squiggles and hit regions to the content box when horizontally scrolled", () => {
  const rects = [
    // Fully scrolled off to the left (field.left = 20).
    { top: 108, bottom: 126, left: -40, right: 10, width: 50, height: 18 },
    // Partially clipped on the right edge (field.right = 280).
    { top: 108, bottom: 126, left: 250, right: 310, width: 60, height: 18 },
  ];
  const calls = [];
  const field = inputField({ scrollLeft: 60 });
  // Patch mirror spans' getBoundingClientRect per span index.
  let spanIdx = 0;
  // Build fresh harness returning per-span rects via a custom test wrapper.
  const customSandbox = {
    document: {
      documentElement: {
        appendChild(el) {
          if (el.id === "lexicon-squiggle-layer") customSandbox.__layer = el;
          if (String(el.id || "").startsWith("lexicon-squiggle-mirror")) {
            customSandbox.__mirror = el;
          }
        },
      },
      getElementById: () => null,
      createElement(tag) {
        const idx = tag === "span" ? spanIdx++ : -1;
        return {
          tagName: tag.toUpperCase(),
          style: {
            setProperty(k, v) {
              this[k] = v;
            },
          },
          offsetWidth: 0,
          children: [],
          classList: { add() {}, remove() {}, contains: () => false },
          appendChild(child) {
            this.children.push(child);
            return child;
          },
          replaceChildren(...children) {
            this.children = children;
          },
          remove() {},
          addEventListener() {},
          removeEventListener() {},
          getBoundingClientRect: () =>
            idx >= 0
              ? rects[idx]
              : { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 },
        };
      },
      createTextNode: (text) => ({ textContent: text }),
      createRange: () => ({ setStart() {}, setEnd() {}, getClientRects: () => [] }),
      addEventListener(type, handler) {
        customSandbox.__docListeners.set(type, handler);
      },
      removeEventListener() {},
    },
    __docListeners: new Map(),
    window: { addEventListener() {}, removeEventListener() {}, scrollX: 0, scrollY: 0 },
    getComputedStyle: () => ({
      fontSize: "15px",
      fontFamily: "sans-serif",
      fontStyle: "normal",
      fontWeight: "400",
      letterSpacing: "normal",
      lineHeight: "20px",
      whiteSpace: "pre",
      overflowWrap: "normal",
      wordBreak: "normal",
      paddingTop: "4px",
      paddingRight: "10px",
      paddingBottom: "4px",
      paddingLeft: "10px",
      borderTopWidth: "1px",
      borderRightWidth: "1px",
      borderBottomWidth: "1px",
      borderLeftWidth: "1px",
    }),
    requestAnimationFrame: (cb) => cb(),
    setTimeout,
    clearTimeout,
    globalThis: {},
  };
  customSandbox.globalThis = customSandbox;
  vm.createContext(customSandbox);
  vm.runInContext(source, customSandbox);
  customSandbox.__lexiconSquiggle.applyFieldSquiggles(
    field,
    [
      { start: 0, end: 6 },
      { start: 20, end: 26 },
    ],
    field.value,
    { onActivate: (index) => calls.push(index) },
  );

  // Content box left = 20 + 1 + 10 = 31; right = 280 - 1 - 10 = 269.
  assert.equal(customSandbox.__layer.children.length, 1);
  assert.equal(customSandbox.__layer.children[0].style.left, "250px");
  assert.equal(customSandbox.__layer.children[0].style.width, "19px");
  // Pointer on clipped-out right overhang must not trigger hit.
  customSandbox.__docListeners.get("mousedown")({ clientX: 275, clientY: 115 });
  assert.deepEqual(calls, []);
  // Pointer inside clipped visible slice triggers hit for index 1.
  customSandbox.__docListeners.get("mousedown")({ clientX: 260, clientY: 115 });
  assert.deepEqual(calls, [1]);
  // Mirror lineHeight matches innerHeight = clientHeight (36) - padT (4) - padB (4) = 28px.
  assert.equal(customSandbox.__mirror.style.lineHeight, "28px");
});

test("scrollToMatch adjusts scrollLeft horizontally for single-line inputs", () => {
  const api = loadSquiggle({
    spanRect: { top: 108, bottom: 126, left: 320, right: 360, width: 40, height: 18 },
  });
  const field = inputField({ scrollLeft: 0 });
  api.applyFieldSquiggles(field, [{ start: 20, end: 26 }], field.value);
  assert.equal(api.scrollToMatch(field, 0), true);
  // spanRect.right (360) > field.right (280) => scrollLeft advances by 84px.
  assert.equal(field.scrollLeft, 84);
});

test("clips textarea and contenteditable squiggles against overflow:auto ancestors", () => {
  const container = {
    tagName: "DIV",
    offsetWidth: 260,
    offsetHeight: 120,
    clientWidth: 256,
    clientHeight: 116,
    parentElement: null,
    getBoundingClientRect: () => ({
      left: 20,
      top: 100,
      right: 280,
      bottom: 220,
      width: 260,
      height: 120,
    }),
  };
  const textarea = {
    tagName: "TEXTAREA",
    value: "above error\nvisible error\nbelow error",
    offsetWidth: 320,
    offsetHeight: 240,
    clientWidth: 316,
    clientHeight: 236,
    scrollTop: 0,
    scrollLeft: 0,
    parentElement: container,
    getBoundingClientRect: () => ({
      left: 22,
      top: 60,
      right: 342,
      bottom: 300,
      width: 320,
      height: 240,
    }),
    addEventListener() {},
    removeEventListener() {},
  };
  const spanRects = [
    // Scrolled above container inner top (102): must be hidden.
    { left: 40, top: 70, right: 120, bottom: 90, width: 80, height: 20 },
    // Visible but overhanging container inner right (278): must clamp to 278.
    { left: 230, top: 140, right: 310, bottom: 160, width: 80, height: 20 },
    // Below container inner bottom (218): baseline 227 > 218 => must be hidden.
    { left: 40, top: 210, right: 120, bottom: 230, width: 80, height: 20 },
  ];
  const calls = [];
  let spanIdx = 0;
  let layer = null;
  const docListeners = new Map();
  const sandbox = {
    document: {
      documentElement: {
        clientWidth: 1000,
        clientHeight: 800,
        appendChild(el) {
          if (el.id === "lexicon-squiggle-layer") layer = el;
        },
      },
      getElementById: () => null,
      createElement(tag) {
        const idx = tag === "span" ? spanIdx++ : -1;
        return {
          tagName: tag.toUpperCase(),
          style: { setProperty(k, v) { this[k] = v; } },
          offsetWidth: 0,
          children: [],
          classList: { add() {}, remove() {}, contains: () => false },
          appendChild(child) { this.children.push(child); return child; },
          replaceChildren(...children) { this.children = children; },
          remove() {},
          addEventListener() {},
          removeEventListener() {},
          getBoundingClientRect: () =>
            idx >= 0
              ? spanRects[idx]
              : { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 },
        };
      },
      createTextNode: (text) => ({ textContent: text }),
      createRange: () => ({ setStart() {}, setEnd() {}, getClientRects: () => [] }),
      addEventListener(type, handler) { docListeners.set(type, handler); },
      removeEventListener() {},
    },
    window: {
      innerWidth: 1000,
      innerHeight: 800,
      scrollX: 0,
      scrollY: 0,
      addEventListener() {},
      removeEventListener() {},
    },
    getComputedStyle(el) {
      if (el === container) {
        return {
          overflow: "auto",
          overflowX: "auto",
          overflowY: "auto",
          borderLeftWidth: "2px",
          borderRightWidth: "2px",
          borderTopWidth: "2px",
          borderBottomWidth: "2px",
          position: "static",
        };
      }
      return {
        fontSize: "14px",
        fontFamily: "sans-serif",
        fontStyle: "normal",
        fontWeight: "400",
        letterSpacing: "normal",
        lineHeight: "20px",
        whiteSpace: "pre-wrap",
        overflowWrap: "break-word",
        wordBreak: "normal",
        paddingTop: "0px",
        paddingRight: "0px",
        paddingBottom: "0px",
        paddingLeft: "0px",
        borderTopWidth: "2px",
        borderRightWidth: "2px",
        borderBottomWidth: "2px",
        borderLeftWidth: "2px",
        position: "static",
      };
    },
    requestAnimationFrame: (cb) => cb(),
    setTimeout,
    clearTimeout,
    globalThis: {},
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox);

  sandbox.__lexiconSquiggle.applyFieldSquiggles(
    textarea,
    [
      { start: 0, end: 5 },
      { start: 12, end: 17 },
      { start: 26, end: 31 },
    ],
    textarea.value,
    { onActivate: (idx) => calls.push(idx) },
  );

  assert.equal(layer.children.length, 1);
  assert.equal(layer.children[0].style.left, "230px");
  assert.equal(layer.children[0].style.width, "48px");
  docListeners.get("mousedown")({ clientX: 290, clientY: 150 });
  assert.deepEqual(calls, []);
  docListeners.get("mousedown")({ clientX: 250, clientY: 150 });
  assert.deepEqual(calls, [1]);
});

test("hides contenteditable squiggles clipped outside nested scroll containers", () => {
  const outer = {
    tagName: "DIV",
    offsetWidth: 200,
    offsetHeight: 100,
    clientWidth: 196,
    clientHeight: 96,
    parentElement: null,
    getBoundingClientRect: () => ({
      left: 50,
      top: 50,
      right: 250,
      bottom: 150,
      width: 200,
      height: 100,
    }),
  };
  const field = {
    tagName: "DIV",
    parentElement: outer,
    getBoundingClientRect: () => ({
      left: 52,
      top: 10,
      right: 280,
      bottom: 240,
      width: 228,
      height: 230,
    }),
  };
  const node = { nodeType: 3 };
  let layer = null;
  const sandbox = {
    document: {
      documentElement: {
        clientWidth: 1000,
        clientHeight: 800,
        appendChild(el) {
          if (el.id === "lexicon-squiggle-layer") layer = el;
        },
      },
      getElementById: () => null,
      createElement: (tag) => ({
        tagName: tag.toUpperCase(),
        style: { setProperty(k, v) { this[k] = v; } },
        children: [],
        appendChild(c) { this.children.push(c); return c; },
        replaceChildren(...c) { this.children = c; },
        remove() {},
      }),
      createRange: () => ({
        setStart() {},
        setEnd() {},
        getClientRects: () => [
          // Above outer inner top (52).
          { left: 60, top: 20, right: 120, bottom: 40, width: 60, height: 20 },
          // Inside intersection (52..248 x 52..148).
          { left: 200, top: 80, right: 270, bottom: 100, width: 70, height: 20 },
        ],
      }),
      addEventListener() {},
      removeEventListener() {},
    },
    window: {
      innerWidth: 1000,
      innerHeight: 800,
      addEventListener() {},
      removeEventListener() {},
    },
    getComputedStyle(el) {
      if (el === outer) {
        return {
          overflow: "hidden",
          borderLeftWidth: "2px",
          borderRightWidth: "2px",
          borderTopWidth: "2px",
          borderBottomWidth: "2px",
          position: "static",
        };
      }
      return { position: "static" };
    },
    requestAnimationFrame: (cb) => cb(),
    setTimeout,
    clearTimeout,
    globalThis: {},
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox);

  sandbox.__lexiconSquiggle.applyFieldSquiggles(
    field,
    [{ startNode: node, startOffset: 0, endNode: node, endOffset: 5 }],
    "hello",
  );
  assert.equal(layer.children.length, 1);
  assert.equal(layer.children[0].style.left, "200px");
  assert.equal(layer.children[0].style.width, "48px");
});

