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
