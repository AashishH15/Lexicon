// Tests for detectEditable.js. The file runs as a classic script, so it
// loads via node:vm. Run: node --test extension/tests/

import test from "node:test";
import assert from "node:assert/strict";

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const source = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "..", "shared", "detectEditable.js"),
  "utf-8",
);
const sandbox = {};
sandbox.Event = class {
  constructor(type, options = {}) {
    this.type = type;
    this.bubbles = options.bubbles ?? false;
  }
};
vm.createContext(sandbox);
vm.runInContext(source, sandbox);
const {
  siteForHost,
  selectorsForHost,
  normalizeText,
  normalizeSegments,
  extractEditableText,
  getSelection,
  replaceEditableText,
  replaceEditableRange,
  replaceRangeDirect,
  replaceContentDirect,
  matchRanges,
  detectEditableFields,
  MAX_FIELDS,
  isNotionEditor,
  isYoutubeEditor,
  isHelperTextarea,
  isEditableElement,
} = sandbox.__lexiconEditable;

// JSON round-trip avoids cross-realm prototype mismatches.
const plain = (value) => JSON.parse(JSON.stringify(value));

test("siteForHost matches known reliability fallbacks", () => {
  assert.equal(siteForHost("mail.google.com"), "mail.google.com");
  assert.equal(siteForHost("sub.slack.com"), "*.slack.com");
  assert.equal(siteForHost("slack.com"), "*.slack.com");
  assert.equal(siteForHost("discord.com"), "discord.com");
  assert.equal(siteForHost("canary.discord.com"), null);
  assert.equal(siteForHost("www.reddit.com"), null);
  assert.equal(siteForHost("example.com"), null);
  assert.equal(siteForHost("gmail.com"), null);
  assert.equal(siteForHost("docs.google.com"), null);
  assert.equal(siteForHost("github.com"), null);
});

test("selectorsForHost includes generic editors on unknown hosts", () => {
  const selectors = selectorsForHost("www.quora.com");
  assert.ok(selectors.some((s) => s.includes("role='textbox'")));
  assert.ok(selectors.some((s) => s.includes("DraftEditor")));
  assert.ok(selectors.some((s) => s.includes("lexical-editor")));
  assert.ok(selectors.includes("textarea"));
  assert.ok(selectors.includes("[contenteditable='true']"));
});

test("selectorsForHost keeps Gmail selectors and adds generics", () => {
  const selectors = selectorsForHost("mail.google.com");
  assert.ok(selectors.some((s) => s.includes("Message Body")));
  assert.ok(selectors.some((s) => s.includes("role='textbox'")));
});

test("selectorsForHost returns site selectors plus generics", () => {
  const gmail = plain(selectorsForHost("mail.google.com"));
  assert.ok(gmail.includes("div[aria-label='Message Body'][contenteditable='true']"));
  assert.ok(gmail.includes(".Am.Al.editable"));
  assert.ok(gmail.includes("div[role='textbox'][contenteditable='true']"));
  assert.ok(plain(selectorsForHost("sub.slack.com")).length > 0);
  // Unknown hosts still get the generic editor selectors.
  assert.ok(plain(selectorsForHost("example.com")).length > 0);
  assert.ok(plain(selectorsForHost("github.com")).includes("textarea"));
});

test("detectEditableFields returns every visible field and keeps focus first", () => {
  const box1 = {
    nodeType: 1,
    tagName: "TEXTAREA",
    getClientRects: () => [{}],
  };
  const box2 = {
    nodeType: 1,
    tagName: "TEXTAREA",
    getClientRects: () => [{}],
  };
  const hidden = {
    nodeType: 1,
    tagName: "TEXTAREA",
    getClientRects: () => [],
  };
  const doc = {
    activeElement: null,
    body: {},
    location: { hostname: "example.com" },
    querySelectorAll: (selector) =>
      selector === "textarea" ? [box1, box2, hidden] : [],
  };

  let fields = detectEditableFields(doc);
  assert.equal(fields.length, 2);
  assert.equal(fields[0], box1);
  assert.equal(fields[1], box2);
  doc.activeElement = box2;
  fields = detectEditableFields(doc);
  assert.equal(fields.length, 2);
  assert.equal(fields[0], box2);
  assert.equal(fields[1], box1);
  fields = detectEditableFields(doc, { visibleOnly: false });
  assert.equal(fields.length, 3);
  assert.equal(fields[2], hidden);
});

test("recognizes Notion and YouTube managed editors", () => {
  const notion = {
    nodeType: 1,
    isContentEditable: true,
    getAttribute: (name) =>
      name === "data-content-editable-leaf" ? "true" : null,
    closest: () => notion,
  };
  const youtube = {
    nodeType: 1,
    isContentEditable: true,
    id: "contenteditable-root",
    getAttribute: () => null,
  };
  assert.equal(isNotionEditor(notion), true);
  assert.equal(isYoutubeEditor(youtube), true);
});

test("normalizeText collapses \\r\\n and lone \\r to \\n", () => {
  assert.equal(normalizeText("teh\r\ncat"), "teh\ncat");
  assert.equal(normalizeText("a\rb\r\nc"), "a\nb\nc");
  assert.equal(normalizeText("a\nb\nc"), "a\nb\nc");
  assert.equal(normalizeText(""), "");
  assert.equal(normalizeText("no breaks"), "no breaks");
});

test("normalizeSegments rebuilds offsets over normalized text", () => {
  const segments = [
    { node: "n1", start: 0, end: 5 }, // "teh\r\n"
    { node: "n2", start: 5, end: 8 }, // "cat"
  ];
  const { text, segments: out } = normalizeSegments("teh\r\ncat", segments);
  assert.equal(text, "teh\ncat");
  assert.deepEqual(plain(out), [
    { node: "n1", start: 0, end: 4 },
    { node: "n2", start: 4, end: 7 },
  ]);
});

const BASIC_SEGMENTS = [
  { node: "n1", start: 0, end: 3 }, // "teh"
  { node: null, start: 3, end: 4 }, // synthetic "\n"
  { node: "n2", start: 4, end: 14 }, // "algoritm"
  { node: null, start: 14, end: 15 }, // synthetic "\n"
  { node: "n3", start: 15, end: 22 }, // "works."
];

test("matchRanges maps a simple match to one node range", () => {
  const ranges = matchRanges([{ offset: 0, length: 3 }], BASIC_SEGMENTS);
  assert.deepEqual(plain(ranges), [
    { startNode: "n1", startOffset: 0, endNode: "n1", endOffset: 3 },
  ]);
});

test("matchRanges bridges a match across a synthetic line break", () => {
  // "teh" + synthetic newline + "algoritm" (offset 0, length 12)
  const ranges = matchRanges([{ offset: 0, length: 12 }], BASIC_SEGMENTS);
  assert.deepEqual(plain(ranges), [
    { startNode: "n1", startOffset: 0, endNode: "n2", endOffset: 8 },
  ]);
});

test("matchRanges snaps a match that starts inside a synthetic break", () => {
  // match "\nalgoritm" (offset 3, length 9)
  const ranges = matchRanges([{ offset: 3, length: 9 }], BASIC_SEGMENTS);
  assert.deepEqual(plain(ranges), [
    { startNode: "n2", startOffset: 0, endNode: "n2", endOffset: 8 },
  ]);
});

test("matchRanges drops invalid and unmappable matches", () => {
  assert.deepEqual(plain(matchRanges([{ offset: 0, length: 0 }], BASIC_SEGMENTS)), []);
  assert.deepEqual(plain(matchRanges([{ offset: -1, length: 3 }], BASIC_SEGMENTS)), []);
  assert.deepEqual(plain(matchRanges([{ offset: 0.5, length: 3 }], BASIC_SEGMENTS)), []);
  assert.deepEqual(plain(matchRanges([{ offset: 3, length: 1 }], BASIC_SEGMENTS)), []);
  assert.deepEqual(plain(matchRanges([{ offset: 100, length: 3 }], BASIC_SEGMENTS)), []);
  assert.deepEqual(plain(matchRanges([null, undefined], BASIC_SEGMENTS)), []);
});

test("matchRanges handles a match ending exactly at a segment boundary", () => {
  const ranges = matchRanges([{ offset: 15, length: 7 }], BASIC_SEGMENTS);
  assert.deepEqual(plain(ranges), [
    { startNode: "n3", startOffset: 0, endNode: "n3", endOffset: 7 },
  ]);
});

test("matchRanges maps multiple matches independently", () => {
  const ranges = matchRanges(
    [
      { offset: 0, length: 3 },
      { offset: 4, length: 8 },
    ],
    BASIC_SEGMENTS,
  );
  assert.equal(ranges.length, 2);
  assert.equal(ranges[0].startNode, "n1");
  assert.equal(ranges[1].startNode, "n2");
});

// Minimal fake DOM for the replace helpers.
function makeElement(tag) {
  return {
    tagName: tag,
    children: [],
    textContent: "",
    appendChild(child) {
      this.children.push(child);
      return child;
    },
  };
}

function makeField({ tag = "DIV", children = [], ownerDocument = null } = {}) {
  return {
    tagName: tag,
    children,
    firstElementChild: children[0] ?? null,
    value: "",
    ownerDocument,
    events: [],
    replaceChildren(...kids) {
      this.children = kids;
      this.firstElementChild = kids[0] ?? null;
    },
    dispatchEvent(event) {
      this.events.push(event);
    },
  };
}

const fakeDoc = { createElement: (tag) => makeElement(tag) };

test("replaceEditableText sets a textarea value and fires input", () => {
  const field = makeField({ ownerDocument: { defaultView: null } });
  replaceEditableText(field, "textarea", "Hello world.");
  assert.equal(field.value, "Hello world.");
  assert.equal(field.events.length, 1);
  assert.equal(field.events[0].type, "input");
  assert.equal(field.events[0].bubbles, true);
});

test("replaceEditableText uses the native setter when the view provides one", () => {
  const proto = {};
  Object.defineProperty(proto, "value", {
    set(value) {
      this._value = value;
    },
  });
  const field = makeField({
    ownerDocument: {
      defaultView: { HTMLTextAreaElement: { prototype: proto } },
    },
  });
  replaceEditableText(field, "textarea", "Native setter.");
  assert.equal(field._value, "Native setter.");
});

test("replaceEditableText normalizes CRLF before writing", () => {
  const field = makeField({ ownerDocument: { defaultView: null } });
  replaceEditableText(field, "textarea", "a\r\nb");
  assert.equal(field.value, "a\nb");
});

test("replaceEditableText rebuilds a contenteditable as block elements", () => {
  const field = makeField({ children: [makeElement("DIV")], ownerDocument: fakeDoc });
  replaceEditableText(field, "contenteditable", "Line one\n\nLine three");
  assert.equal(field.children.length, 3);
  assert.equal(field.children[0].tagName, "DIV");
  assert.equal(field.children[0].textContent, "Line one");
  assert.equal(field.children[1].children[0].tagName, "BR");
  assert.equal(field.children[2].textContent, "Line three");
  assert.equal(field.events.length, 1);
});

test("replaceEditableText matches the block tag on Slack-style editors", () => {
  const field = makeField({ children: [makeElement("P")], ownerDocument: fakeDoc });
  replaceEditableText(field, "contenteditable", "A\nB");
  assert.equal(field.children[0].tagName, "P");
  assert.equal(field.children[1].tagName, "P");
});

test("extractEditableText reads a textarea value", () => {
  const field = makeField({ tag: "TEXTAREA", ownerDocument: fakeDoc });
  field.value = "Teh cat.";
  const result = extractEditableText(field);
  assert.equal(result.kind, "textarea");
  assert.equal(result.text, "Teh cat.");
  assert.equal(result.segments, null);
});

test("getSelection returns only the selected textarea text", () => {
  const field = makeField({ tag: "TEXTAREA", ownerDocument: fakeDoc });
  field.value = "Rewrite only this sentence.";
  field.selectionStart = 8;
  field.selectionEnd = 24;
  assert.deepEqual(plain(getSelection(field)), {
    start: 8,
    end: 24,
    text: "only this senten",
  });
});

test("replaceEditableRange preserves unselected textarea text", () => {
  const field = makeField({
    tag: "TEXTAREA",
    ownerDocument: { defaultView: null },
  });
  field.value = "Keep this. Rewrite this. Keep that.";
  assert.equal(
    replaceEditableRange(field, "textarea", 11, 24, "Update this."),
    true,
  );
  assert.equal(field.value, "Keep this. Update this. Keep that.");
  assert.equal(field.events.length, 1);
});

test("replaceRangeDirect replaces a mapped range and fires input", () => {
  const node = { nodeType: 3, data: "Teh algoritm works." };
  const field = makeField({
    children: [makeElement("DIV")],
    ownerDocument: {
      defaultView: null,
      createTextNode: (data) => ({ nodeType: 3, data }),
      createRange() {
        return {
          startOffset: 0,
          setStart(node, offset) {
            this.startNode = node;
            this.startOffset = offset;
          },
          setEnd(node, offset) {
            this.endNode = node;
            this.endOffset = offset;
          },
          deleteContents() {
            this.startNode.data =
              this.startNode.data.slice(0, this.startOffset) +
              this.endNode.data.slice(this.endOffset);
          },
          insertNode(textNode) {
            const pos = this.startOffset;
            this.startNode.data =
              this.startNode.data.slice(0, pos) +
              textNode.data +
              this.startNode.data.slice(pos);
          },
        };
      },
    },
  });
  const mapped = {
    startNode: node,
    startOffset: 0,
    endNode: node,
    endOffset: 3,
  };
  assert.equal(replaceRangeDirect(field, mapped, "The"), true);
  assert.equal(node.data, "The algoritm works.");
  assert.equal(field.events.length, 1);
  assert.equal(field.events[0].type, "input");
  assert.equal(field.events[0].bubbles, true);
});

test("replaceRangeDirect fails safely on a missing mapping", () => {
  const field = makeField({ ownerDocument: { defaultView: null } });
  assert.equal(replaceRangeDirect(field, null, "The"), false);
  assert.equal(field.events.length, 0);
});

test("replaceRangeDirect fails safely without an owner document", () => {
  const field = makeField();
  assert.equal(
    replaceRangeDirect(
      field,
      { startNode: { nodeType: 3 }, startOffset: 0 },
      "The",
    ),
    false,
  );
});

test("replaceContentDirect sets a textarea value and fires input", () => {
  const field = makeField({ ownerDocument: { defaultView: null } });
  assert.equal(replaceContentDirect(field, "textarea", "Hello world."), true);
  assert.equal(field.value, "Hello world.");
  assert.equal(field.events.length, 1);
  assert.equal(field.events[0].type, "input");
});

test("replaceContentDirect rebuilds a contenteditable without execCommand", () => {
  const field = makeField({ children: [makeElement("DIV")], ownerDocument: fakeDoc });
  assert.equal(replaceContentDirect(field, "contenteditable", "Line one\nLine two"), true);
  assert.equal(field.children.length, 2);
  assert.equal(field.children[0].tagName, "DIV");
  assert.equal(field.children[0].textContent, "Line one");
  assert.equal(field.children[1].textContent, "Line two");
  assert.equal(field.events.length, 1);
});

test("replaceContentDirect refuses Slate editors", () => {
  const field = makeField({ children: [makeElement("DIV")], ownerDocument: fakeDoc });
  field.nodeType = 1;
  field.getAttribute = () => "true";
  assert.equal(replaceContentDirect(field, "contenteditable", "Ignored."), false);
  assert.equal(field.children.length, 1);
  assert.equal(field.events.length, 0);
});

test("replaceContentDirect refuses Draft.js editors", () => {
  const field = makeField({ children: [makeElement("DIV")], ownerDocument: fakeDoc });
  field.nodeType = 1;
  field.getAttribute = () => null;
  field.classList = { contains: (name) => name === "public-DraftEditor-content" };
  field.closest = () => null;
  assert.equal(replaceContentDirect(field, "contenteditable", "Ignored."), false);
  assert.equal(field.events.length, 0);
});

test("replaceRangeDirect and replaceContentDirect are exported", () => {
  assert.equal(typeof sandbox.__lexiconEditable.replaceRangeDirect, "function");
  assert.equal(typeof sandbox.__lexiconEditable.replaceContentDirect, "function");
  assert.equal(typeof sandbox.__lexiconEditable.isFrameworkEditor, "function");
});

test("isHelperTextarea detects virtual editor input sinks", () => {
  const standardTextarea = {
    tagName: "TEXTAREA",
    className: "form-control",
    getAttribute: () => null,
    hasAttribute: () => false,
  };
  const cangjieInput = {
    tagName: "TEXTAREA",
    className: "",
    getAttribute: () => null,
    hasAttribute: (attr) => attr === "data-cangjie-input",
  };
  const cangjieDocKey = {
    tagName: "TEXTAREA",
    className: "",
    getAttribute: () => null,
    hasAttribute: (attr) => attr === "data-cangjie-dockey",
  };
  const ariaHiddenTextarea = {
    tagName: "TEXTAREA",
    className: "",
    getAttribute: (attr) => (attr === "aria-hidden" ? "true" : null),
    hasAttribute: () => false,
  };
  const monacoInput = {
    tagName: "TEXTAREA",
    className: "inputarea monaco-mouse-cursor-text",
    getAttribute: () => null,
    hasAttribute: () => false,
  };
  const aceInput = {
    tagName: "TEXTAREA",
    className: "ace_text-input",
    getAttribute: () => null,
    hasAttribute: () => false,
  };
  const tinyTrap = {
    tagName: "TEXTAREA",
    className: "",
    getAttribute: () => null,
    hasAttribute: () => false,
    getBoundingClientRect: () => ({ top: 0, bottom: 1, left: 0, right: 1, width: 1, height: 1 }),
  };

  assert.equal(isHelperTextarea(standardTextarea), false);
  assert.equal(isHelperTextarea(cangjieInput), true);
  assert.equal(isHelperTextarea(cangjieDocKey), true);
  assert.equal(isHelperTextarea(ariaHiddenTextarea), true);
  assert.equal(isHelperTextarea(monacoInput), true);
  assert.equal(isHelperTextarea(aceInput), true);
  assert.equal(isHelperTextarea(tinyTrap), true);
});

test("isEditableElement accepts real textareas and rejects helper textareas", () => {
  const realTextarea = {
    nodeType: 1,
    tagName: "TEXTAREA",
    className: "",
    getAttribute: () => null,
    hasAttribute: () => false,
  };
  const helperTextarea = {
    nodeType: 1,
    tagName: "TEXTAREA",
    className: "",
    getAttribute: () => null,
    hasAttribute: (attr) => attr === "data-cangjie-input",
  };
  const disabledTextarea = {
    nodeType: 1,
    tagName: "TEXTAREA",
    disabled: true,
    getAttribute: () => null,
    hasAttribute: () => false,
  };
  const readOnlyTextarea = {
    nodeType: 1,
    tagName: "TEXTAREA",
    readOnly: true,
    getAttribute: () => null,
    hasAttribute: () => false,
  };

  assert.equal(isEditableElement(realTextarea), true);
  assert.equal(isEditableElement(helperTextarea), false);
  assert.equal(isEditableElement(disabledTextarea), false);
  assert.equal(isEditableElement(readOnlyTextarea), false);
});

test("detectEditableFields ignores helper textareas even when active", () => {
  const realBox = {
    nodeType: 1,
    tagName: "TEXTAREA",
    className: "",
    getAttribute: () => null,
    hasAttribute: () => false,
    getClientRects: () => [{}],
  };
  const helperBox = {
    nodeType: 1,
    tagName: "TEXTAREA",
    className: "inputarea",
    getAttribute: () => null,
    hasAttribute: (attr) => attr === "data-cangjie-input",
    getClientRects: () => [{}],
  };
  const doc = {
    activeElement: helperBox,
    body: {},
    location: { hostname: "example.com" },
    querySelectorAll: (selector) => (selector === "textarea" ? [helperBox, realBox] : []),
  };

  const fields = detectEditableFields(doc);
  assert.equal(fields.length, 1);
  assert.equal(fields[0], realBox);
});

function makeTextarea({ visible = true } = {}) {
  const field = {
    nodeType: 1,
    tagName: "TEXTAREA",
    rectReads: 0,
    getAttribute: () => null,
    getClientRects() {
      field.rectReads += 1;
      return visible ? [{}] : [];
    },
  };
  return field;
}

const makeTextareas = (length, options) =>
  Array.from({ length }, () => makeTextarea(options));

function makeRoot(textareas, elements = []) {
  return {
    querySelectorAll: (selector) =>
      selector === "textarea" ? textareas : selector === "*" ? elements : [],
  };
}

const makePage = (textareas, elements) => ({
  activeElement: null,
  body: {},
  location: { hostname: "example.com" },
  ...makeRoot(textareas, elements),
});

test("detectEditableFields returns at most 50 fields", () => {
  assert.equal(MAX_FIELDS, 50);
  assert.equal(detectEditableFields(makePage(makeTextareas(50))).length, 50);
  assert.equal(detectEditableFields(makePage(makeTextareas(51))).length, 50);
  assert.equal(
    detectEditableFields(makePage(makeTextareas(200, { visible: false })), {
      visibleOnly: false,
    }).length,
    50,
  );
});

test("detectEditableFields prefers visible fields over earlier hidden fields", () => {
  const hidden = makeTextareas(80, { visible: false });
  const visible = makeTextareas(10);
  const fields = detectEditableFields(makePage([...hidden, ...visible]), {
    visibleOnly: false,
  });
  assert.equal(fields.length, 50);
  assert.ok(visible.every((field) => fields.includes(field)));
});

test("detectEditableFields always includes the focused field", () => {
  for (const visible of [true, false]) {
    const focused = makeTextarea({ visible });
    const page = makePage([...makeTextareas(80), focused]);
    page.activeElement = focused;
    const fields = detectEditableFields(page, { visibleOnly: false });
    assert.equal(fields.length, 50);
    assert.equal(fields[0], focused);
  }
});

test("detectEditableFields counts fields in open shadow roots", () => {
  const shadowFields = makeTextareas(40);
  const host = { shadowRoot: makeRoot(shadowFields) };
  const fields = detectEditableFields(makePage(makeTextareas(30), [host]));
  assert.equal(fields.length, 50);
  assert.equal(shadowFields.filter((field) => fields.includes(field)).length, 20);
});

test("detectEditableFields stops when it has enough visible fields", () => {
  const textareas = makeTextareas(500);
  const page = makePage(textareas);
  const selectors = [];
  const { querySelectorAll } = page;
  page.querySelectorAll = (selector) => {
    selectors.push(selector);
    return querySelectorAll(selector);
  };
  detectEditableFields(page, { visibleOnly: false });
  assert.equal(textareas.filter((field) => field.rectReads > 0).length, 50);
  assert.ok(!selectors.includes("*"));
});

function makeInput({
  attrs = {},
  props = {},
  rect = { left: 20, top: 20, right: 420, bottom: 58, width: 400, height: 38 },
  labels = [],
  form = null,
} = {}) {
  const attrMap = new Map(
    Object.entries(attrs).map(([key, value]) => [key.toLowerCase(), String(value)]),
  );
  return {
    nodeType: 1,
    tagName: "INPUT",
    value: "",
    disabled: false,
    readOnly: false,
    maxLength: -1,
    labels,
    form,
    ownerDocument: fakeDoc,
    events: [],
    getAttribute(name) {
      const key = String(name).toLowerCase();
      return attrMap.has(key) ? attrMap.get(key) : null;
    },
    hasAttribute(name) {
      return attrMap.has(String(name).toLowerCase());
    },
    getBoundingClientRect: rect ? () => ({ ...rect }) : undefined,
    getClientRects: () => (rect && rect.width > 0 && rect.height > 0 ? [rect] : []),
    dispatchEvent(event) {
      this.events.push(event);
    },
    ...props,
  };
}

test("selectorsForHost puts single-line text input selectors after textarea and contenteditable", () => {
  const selectors = plain(selectorsForHost("example.com"));
  const textareaIdx = selectors.indexOf("textarea");
  const ceIdx = selectors.indexOf("[contenteditable='true']");
  const inputTypeIdx = selectors.findIndex((s) =>
    s.toLowerCase().includes("input[type='text'"),
  );
  const inputNoTypeIdx = selectors.indexOf("input:not([type])");
  assert.ok(textareaIdx >= 0 && ceIdx >= 0);
  assert.ok(inputTypeIdx > textareaIdx && inputTypeIdx > ceIdx);
  assert.ok(inputNoTypeIdx > textareaIdx && inputNoTypeIdx > ceIdx);
});

test("isEditableElement allows eligible text inputs and omitted-type inputs", () => {
  assert.equal(isEditableElement(makeInput({ attrs: { type: "text" } })), true);
  assert.equal(isEditableElement(makeInput({ attrs: { type: "TEXT" } })), true);
  assert.equal(isEditableElement(makeInput({ attrs: {} })), true);
  assert.equal(
    isEditableElement(makeInput({ attrs: { type: "text", autocomplete: "off" } })),
    true,
  );
  assert.equal(
    isEditableElement(
      makeInput({
        attrs: {
          type: "text",
          name: "subject",
          placeholder: "Key takeaways for opinion piece",
          "aria-label": "Research title",
          spellcheck: "false",
        },
      }),
    ),
    true,
  );
  assert.equal(
    isEditableElement(makeInput({ attrs: { type: "text", placeholder: "Discard draft title" } })),
    true,
  );
});

test("isEditableElement excludes non-text, empty, and invalid input types", () => {
  for (const type of [
    "password",
    "email",
    "url",
    "tel",
    "number",
    "search",
    "hidden",
    "date",
    "datetime-local",
    "time",
    "color",
    "range",
    "file",
    "checkbox",
    "radio",
    "submit",
    "",
    "passwrod",
  ]) {
    assert.equal(
      isEditableElement(makeInput({ attrs: { type } })),
      false,
      `expected type="${type}" to be excluded`,
    );
  }
  assert.equal(
    isEditableElement(makeInput({ attrs: { type: "text" }, props: { type: "password" } })),
    false,
  );
});

test("isEditableElement excludes disabled, readonly, aria-disabled, list, non-writing roles, and inputmode", () => {
  const excluded = [
    makeInput({ attrs: { type: "text" }, props: { disabled: true } }),
    makeInput({ attrs: { type: "text" }, props: { readOnly: true } }),
    makeInput({ attrs: { type: "text", "aria-hidden": "true" } }),
    makeInput({ attrs: { type: "text", "aria-disabled": "true" } }),
    makeInput({ attrs: { type: "text", list: "suggestions" } }),
    makeInput({ attrs: { type: "text", role: "searchbox" } }),
    makeInput({ attrs: { type: "text", role: "combobox" } }),
    makeInput({ attrs: { type: "text", role: "spinbutton" } }),
    makeInput({ attrs: { type: "text", "aria-autocomplete": "list" } }),
    makeInput({ attrs: { type: "text", "aria-autocomplete": "both" } }),
    makeInput({ attrs: { type: "text", inputmode: "numeric" } }),
    makeInput({ attrs: { type: "text", inputmode: "decimal" } }),
    makeInput({ attrs: { type: "text", inputmode: "tel" } }),
    makeInput({ attrs: { type: "text", inputmode: "email" } }),
    makeInput({ attrs: { type: "text", inputmode: "url" } }),
    makeInput({ attrs: { type: "text", inputmode: "search" } }),
  ];
  for (const el of excluded) {
    assert.equal(isEditableElement(el), false);
  }
});

test("isEditableElement excludes sensitive autocomplete tokens including multi-token lists", () => {
  for (const ac of [
    "current-password",
    "new-password",
    "one-time-code",
    "username",
    "email",
    "tel",
    "tel-national",
    "section-home billing cc-number",
    "shipping postal-code",
    "cc-csc",
    "webauthn",
    "bday",
    "bday-year",
    "street-address",
    "address-line1",
    "given-name",
    "family-name",
    "name",
    "url",
    "transaction-amount",
  ]) {
    assert.equal(
      isEditableElement(makeInput({ attrs: { type: "text", autocomplete: ac } })),
      false,
      `expected autocomplete="${ac}" to be excluded`,
    );
  }
});

test("isEditableElement excludes sensitive attribute patterns across camelCase, snake_case, kebab-case, and brackets", () => {
  const cases = [
    { name: "user_password" },
    { name: "userPassword" },
    { name: "pw" },
    { id: "login_pw" },
    { name: "form[api_key]" },
    { name: "apiKey" },
    { name: "OTPCode" },
    { name: "ccNumber" },
    { name: "form[cc_number]" },
    { name: "cvv" },
    { name: "cvc" },
    { name: "ssn" },
    { name: "passcode" },
    { name: "pin_code" },
    { name: "PIN1" },
    { name: "OTP1" },
    { id: "MFA1" },
    { name: "SSN1" },
    { name: "PWD1" },
    { id: "csrfToken" },
    { id: "secretKey" },
    { "aria-label": "Captcha response" },
    { "aria-label": "Coupon code" },
    { "aria-label": "Search issues" },
    { placeholder: "Enter promo code" },
    { placeholder: "Paste domain or URL" },
    { placeholder: "Username or login" },
    { placeholder: "Enter query" },
    { placeholder: "Recovery seed phrase" },
  ];
  for (const attrs of cases) {
    assert.equal(
      isEditableElement(makeInput({ attrs: { type: "text", ...attrs } })),
      false,
      `expected ${JSON.stringify(attrs)} to be excluded`,
    );
  }
  // Benign uppercase-before-digit labels must stay editable.
  for (const attrs of [{ name: "Line1" }, { name: "Part2" }, { id: "Chapter3" }]) {
    assert.equal(
      isEditableElement(makeInput({ attrs: { type: "text", ...attrs } })),
      true,
      `expected ${JSON.stringify(attrs)} to remain eligible`,
    );
  }
  // Bare "pw" in placeholder should not trigger false positives if only checked on name/id.
  assert.equal(
    isEditableElement(
      makeInput({
        attrs: { type: "text", name: "title", id: "subject", placeholder: "PW summary" },
      }),
    ),
    true,
  );
});

test("isEditableElement checks associated labels with strict secret subset", () => {
  assert.equal(
    isEditableElement(
      makeInput({
        attrs: { type: "text", id: "f1", name: "f1" },
        labels: [{ textContent: "Password" }],
      }),
    ),
    false,
  );
  assert.equal(
    isEditableElement(
      makeInput({
        attrs: { type: "text", id: "f2", name: "f2" },
        labels: [{ textContent: "PIN" }],
      }),
    ),
    false,
  );
  // Helper text mentioning search/URL in a label must not block a real title field.
  assert.equal(
    isEditableElement(
      makeInput({
        attrs: { type: "text", id: "post-title", name: "title" },
        labels: [{ textContent: "Title (shown in search results)" }],
      }),
    ),
    true,
  );
});

test("isEditableElement excludes small auth forms with a password field", () => {
  const pw = makeInput({ attrs: { type: "password", name: "secret_field" } });
  const user = makeInput({ attrs: { type: "text", name: "f1", id: "f1" } });
  const smallForm = {
    querySelectorAll: (selector) => (selector === "input" ? [user, pw] : []),
  };
  user.form = smallForm;
  pw.form = smallForm;
  assert.equal(isEditableElement(user), false);

  // Large form (> 3 text/password/email inputs) should not blanket-block unrelated title fields.
  const other1 = makeInput({ attrs: { type: "text", name: "note1" } });
  const other2 = makeInput({ attrs: { type: "text", name: "note2" } });
  const other3 = makeInput({ attrs: { type: "text", name: "note3" } });
  const bigForm = {
    querySelectorAll: (selector) =>
      selector === "input" ? [user, pw, other1, other2, other3] : [],
  };
  other1.form = bigForm;
  assert.equal(isEditableElement(other1), true);
});

test("isEditableElement enforces maxLength and size thresholds while allowing 0x0 hidden boxes", () => {
  assert.equal(isEditableElement(makeInput({ attrs: { type: "text", maxlength: "6" } })), false);
  assert.equal(isEditableElement(makeInput({ attrs: { type: "text", maxlength: "19" } })), false);
  assert.equal(isEditableElement(makeInput({ attrs: { type: "text", maxlength: "0" } })), false);
  assert.equal(isEditableElement(makeInput({ attrs: { type: "text", maxlength: "20" } })), true);
  assert.equal(isEditableElement(makeInput({ attrs: { type: "text" }, props: { maxLength: -1 } })), true);
  assert.equal(
    isEditableElement(
      makeInput({
        attrs: { type: "text" },
        rect: { left: 0, top: 0, right: 199, bottom: 38, width: 199, height: 38 },
      }),
    ),
    false,
  );
  assert.equal(
    isEditableElement(
      makeInput({
        attrs: { type: "text" },
        rect: { left: 0, top: 0, right: 320, bottom: 25, width: 320, height: 25 },
      }),
    ),
    false,
  );
  assert.equal(
    isEditableElement(
      makeInput({
        attrs: { type: "text" },
        rect: { left: 0, top: 0, right: 200, bottom: 26, width: 200, height: 26 },
      }),
    ),
    true,
  );
  assert.equal(
    isEditableElement(
      makeInput({
        attrs: { type: "text" },
        rect: { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 },
      }),
    ),
    true,
  );
});

test("password inputs stay excluded forever after dynamic type toggle to text", () => {
  const revealed = makeInput({ attrs: { type: "password", name: "f1" } });
  assert.equal(isEditableElement(revealed), false);
  revealed.getAttribute = (name) => (String(name).toLowerCase() === "type" ? "text" : null);
  revealed.type = "text";
  assert.equal(isEditableElement(revealed), false);

  const unseenAtFocus = makeInput({ attrs: { type: "password", name: "f2" } });
  assert.equal(typeof sandbox.__lexiconEditable.markPasswordInputs, "function");
  sandbox.__lexiconEditable.markPasswordInputs({
    querySelectorAll: (selector) =>
      selector.toLowerCase().includes("password") ? [unseenAtFocus] : [],
  });
  unseenAtFocus.getAttribute = (name) =>
    String(name).toLowerCase() === "type" ? "text" : null;
  unseenAtFocus.type = "text";
  assert.equal(isEditableElement(unseenAtFocus), false);
});

test("extractEditableText, getSelection, and replace helpers support kind=input with native HTMLInputElement setter and newline collapse", () => {
  const proto = {};
  Object.defineProperty(proto, "value", {
    set(value) {
      this._nativeValue = value;
      this.value = value;
    },
  });
  const input = makeInput({
    attrs: { type: "text" },
    props: {
      value: "Subject errror line",
      selectionStart: 8,
      selectionEnd: 14,
      setSelectionRange(start, end) {
        this.selectionStart = start;
        this.selectionEnd = end;
      },
      ownerDocument: {
        defaultView: { HTMLInputElement: { prototype: proto } },
      },
    },
  });

  const extracted = extractEditableText(input);
  assert.equal(extracted.kind, "input");
  assert.equal(extracted.text, "Subject errror line");
  assert.deepEqual(plain(getSelection(input)), {
    start: 8,
    end: 14,
    text: "errror",
  });

  assert.equal(replaceEditableRange(input, "input", 8, 14, "error\r\nnow"), true);
  assert.equal(input._nativeValue, "Subject error now line");
  assert.equal(input.value, "Subject error now line");
  assert.equal(input.selectionStart, 17);
  assert.equal(input.events.length, 1);
  assert.equal(input.events[0].type, "input");

  assert.equal(replaceEditableText(input, "input", "Line one\n\nLine two"), true);
  assert.equal(input._nativeValue, "Line one Line two");
  assert.equal(input.events.length, 2);
});

test("markPasswordInputs recurses into descendant open shadow roots", () => {
  const hiddenPw = makeInput({ attrs: { type: "password", name: "f3" } });
  const nestedShadow = {
    querySelectorAll: (selector) =>
      selector.toLowerCase().includes("password") ? [hiddenPw] : [],
  };
  const innerHost = { shadowRoot: nestedShadow };
  const outerShadow = {
    querySelectorAll: (selector) => (selector === "*" ? [innerHost] : []),
  };
  const outerHost = { shadowRoot: outerShadow };
  const wrapper = {
    nodeType: 1,
    tagName: "DIV",
    querySelectorAll: (selector) => (selector === "*" ? [outerHost] : []),
  };

  sandbox.__lexiconEditable.markPasswordInputs(wrapper);
  hiddenPw.getAttribute = (name) =>
    String(name).toLowerCase() === "type" ? "text" : null;
  hiddenPw.type = "text";
  assert.equal(isEditableElement(hiddenPw), false);
});

test("heuristic accuracy allows Email subject while rejecting email address, trailing digits, banking tokens, and aria-labelledby secrets", () => {
  assert.equal(
    isEditableElement(
      makeInput({
        attrs: { type: "text", name: "subject", placeholder: "Email subject" },
      }),
    ),
    true,
  );
  assert.equal(
    isEditableElement(
      makeInput({
        attrs: { type: "text", name: "title", placeholder: "Email title" },
      }),
    ),
    true,
  );

  for (const attrs of [
    { placeholder: "Email address" },
    { placeholder: "Work email" },
    { name: "apiKey1" },
    { name: "pin1" },
    { name: "otp1" },
    { name: "pw1" },
    { name: "pwd1" },
    { name: "password1" },
    { name: "card_exp" },
    { name: "bank_routing" },
    { name: "acct_num" },
    { name: "swift_code" },
    { name: "sort_code" },
    { name: "last4" },
  ]) {
    assert.equal(
      isEditableElement(makeInput({ attrs: { type: "text", ...attrs } })),
      false,
      `expected ${JSON.stringify(attrs)} to be excluded`,
    );
  }

  // Labels with Enter your PIN / email / username.
  for (const labelText of ["Enter your PIN", "Email address", "Username"]) {
    assert.equal(
      isEditableElement(
        makeInput({
          attrs: { type: "text", name: "f1" },
          labels: [{ textContent: labelText }],
        }),
      ),
      false,
      `expected label "${labelText}" to be excluded`,
    );
  }

  // aria-labelledby referencing a secret label element.
  const secretDoc = {
    getElementById: (id) => (id === "pw-lbl" ? { textContent: "Password" } : null),
  };
  assert.equal(
    isEditableElement(
      makeInput({
        attrs: { type: "text", name: "f2", "aria-labelledby": "pw-lbl" },
        props: { ownerDocument: secretDoc },
      }),
    ),
    false,
  );
});

function makeMultiline(tagName, { attrs = {}, labels = [], props = {} } = {}) {
  const attrMap = new Map(
    Object.entries(attrs).map(([key, value]) => [key.toLowerCase(), String(value)]),
  );
  return {
    nodeType: 1,
    tagName,
    isContentEditable: tagName !== "TEXTAREA",
    disabled: false,
    readOnly: false,
    labels,
    ownerDocument: fakeDoc,
    getAttribute(name) {
      const key = String(name).toLowerCase();
      return attrMap.has(key) ? attrMap.get(key) : null;
    },
    hasAttribute(name) {
      return attrMap.has(String(name).toLowerCase());
    },
    getBoundingClientRect: () => ({ width: 320, height: 120, top: 0, left: 0, right: 320, bottom: 120 }),
    getClientRects: () => [{ width: 320, height: 120 }],
    ...props,
  };
}

test("isEditableElement excludes aria-disabled, sensitive autocomplete, and secret labels on textarea and contenteditable", () => {
  const makeCe = (opts = {}) =>
    makeMultiline("DIV", {
      ...opts,
      attrs: { contenteditable: "true", ...(opts.attrs || {}) },
    });
  const makeTa = (opts = {}) => makeMultiline("TEXTAREA", opts);

  const secretDoc = {
    getElementById: (id) =>
      id === "sec-lbl" ? { textContent: "MFA backup code" } : null,
  };

  const excluded = [
    makeTa({ attrs: { "aria-disabled": "true" } }),
    makeTa({ attrs: { "aria-disabled": "TRUE" } }),
    makeCe({ attrs: { "aria-disabled": "true" } }),
    makeTa({ attrs: { autocomplete: "one-time-code" } }),
    makeTa({ attrs: { autocomplete: "current-password" } }),
    makeCe({ attrs: { autocomplete: "cc-number" } }),
    makeTa({ attrs: { name: "api_key" } }),
    makeTa({ attrs: { id: "privateKey" } }),
    makeTa({ attrs: { name: "pw" } }),
    makeCe({ attrs: { name: "pw" } }),
    makeCe({ attrs: { "aria-label": "Recovery phrase" } }),
    makeTa({ attrs: { "aria-label": "Bearer token" } }),
    makeTa({ labels: [{ textContent: "Client secret" }] }),
    makeCe({
      attrs: { "aria-labelledby": "sec-lbl" },
      props: { ownerDocument: secretDoc },
    }),
  ];
  for (const el of excluded) {
    assert.equal(isEditableElement(el), false, `expected ${el.tagName} to be excluded`);
  }
});

test("isEditableElement keeps non-secret multiline fields with email, url, search, endpoint, or username labels", () => {
  const makeCe = (attrs) =>
    makeMultiline("DIV", { attrs: { contenteditable: "true", ...attrs } });
  const makeTa = (attrs) => makeMultiline("TEXTAREA", { attrs });

  const allowed = [
    makeTa({ "aria-label": "Email body" }),
    makeCe({ "aria-label": "Email body" }),
    makeTa({ name: "search_notes" }),
    makeTa({ placeholder: "Paste URL references" }),
    makeCe({ "aria-label": "API endpoint description" }),
    makeTa({ name: "username_bio" }),
  ];
  for (const el of allowed) {
    assert.equal(isEditableElement(el), true, `expected ${el.tagName} to stay editable`);
  }
});

test("isEditableElement excludes label[for], wrapping label, lowercase concatenated secret names, and uppercase aria-hidden", () => {
  const makeCe = (opts = {}) =>
    makeMultiline("DIV", {
      ...opts,
      attrs: { contenteditable: "true", ...(opts.attrs || {}) },
    });
  const makeTa = (opts = {}) => makeMultiline("TEXTAREA", opts);

  const forLabelDoc = {
    querySelectorAll: (selector) =>
      selector === "label[for]"
        ? [
            {
              getAttribute: (name) => (name === "for" ? "ssh-box" : null),
              textContent: "SSH Private Key",
            },
          ]
        : [],
  };
  assert.equal(
    isEditableElement(
      makeCe({
        attrs: { id: "ssh-box" },
        props: { ownerDocument: forLabelDoc },
      }),
    ),
    false,
  );

  // Wrapping <label> fallback when el.labels is absent.
  assert.equal(
    isEditableElement(
      makeTa({
        props: {
          closest: (selector) =>
            selector === "label" ? { textContent: "Paste client secret" } : null,
        },
      }),
    ),
    false,
  );

  for (const name of ["privatekey", "sshkey", "seedphrase", "clientsecret", "secretkey", "accesskey", "recoveryphrase", "backupcode", "authcode", "onetimecode"]) {
    assert.equal(isEditableElement(makeTa({ attrs: { name } })), false, name);
    assert.equal(isEditableElement(makeCe({ attrs: { name } })), false, `ce:${name}`);
  }

  assert.equal(isEditableElement(makeTa({ attrs: { "aria-hidden": "TRUE" } })), false);
  assert.equal(isEditableElement(makeCe({ attrs: { "aria-hidden": " TRUE " } })), false);
});

test("isEditableElement excludes inputs paired with form=id and open shadow-root password fields", () => {
  // External password linked via form.elements.
  const userWithElements = makeInput({ attrs: { type: "text", name: "f1" } });
  const extPw = makeInput({ attrs: { type: "password", form: "ext-login", name: "f2" } });
  const formWithElements = {
    tagName: "FORM",
    elements: [userWithElements, extPw],
    querySelectorAll: (selector) => (selector === "input" ? [userWithElements] : []),
  };
  userWithElements.form = formWithElements;
  assert.equal(isEditableElement(userWithElements), false);

  // External password linked via same-root [form="id"] when form.elements is absent.
  const userNoElements = makeInput({ attrs: { type: "text", name: "f1" } });
  const extPwNoElements = makeInput({
    attrs: { type: "password", form: "ext-login-2", name: "f2" },
  });
  const sharedRoot = {
    querySelectorAll: (selector) => (selector === "[form]" ? [extPwNoElements] : []),
  };
  const formNoElements = {
    tagName: "FORM",
    getAttribute: (name) => (String(name).toLowerCase() === "id" ? "ext-login-2" : null),
    getRootNode: () => sharedRoot,
    querySelectorAll: (selector) => (selector === "input" ? [userNoElements] : []),
  };
  userNoElements.form = formNoElements;
  assert.equal(isEditableElement(userNoElements), false);

  // External text input linked via form="id" to a form containing a password field.
  const extUser = makeInput({ attrs: { type: "text", form: "ext-login-3", name: "f1" } });
  const innerPw = makeInput({ attrs: { type: "password", name: "f2" } });
  const form3 = {
    tagName: "FORM",
    getAttribute: (name) => (String(name).toLowerCase() === "id" ? "ext-login-3" : null),
    querySelectorAll: (selector) => (selector === "input" ? [innerPw] : []),
  };
  const doc3 = {
    getElementById: (id) => (id === "ext-login-3" ? form3 : null),
    querySelectorAll: (selector) => (selector === "[form]" ? [extUser] : []),
  };
  extUser.getRootNode = () => doc3;
  extUser.ownerDocument = doc3;
  form3.getRootNode = () => doc3;
  assert.equal(isEditableElement(extUser), false);

  // Deduplication: same control returned by elements, querySelectorAll, and [form] counts once.
  const dupUser = makeInput({ attrs: { type: "text", form: "dup-login", name: "f1" } });
  const dupPw = makeInput({ attrs: { type: "password", form: "dup-login", name: "f2" } });
  const dupRoot = {
    querySelectorAll: (selector) => (selector === "[form]" ? [dupUser, dupPw] : []),
  };
  const dupForm = {
    tagName: "FORM",
    elements: [dupUser, dupPw],
    getAttribute: (name) => (String(name).toLowerCase() === "id" ? "dup-login" : null),
    getRootNode: () => dupRoot,
    querySelectorAll: (selector) => (selector === "input" ? [dupUser, dupPw] : []),
  };
  dupUser.form = dupForm;
  assert.equal(isEditableElement(dupUser), false);

  // Password input inside an open shadow root nested in <form>.
  const lightUser = makeInput({ attrs: { type: "text", name: "f1" } });
  const shadowPw = makeInput({ attrs: { type: "password", name: "f2" } });
  const pwShadowRoot = {
    querySelectorAll: (selector) =>
      selector === "input" ||
      (selector.toLowerCase().includes("password") &&
        shadowPw.getAttribute("type") === "password")
        ? [shadowPw]
        : [],
  };
  const pwHost = { shadowRoot: pwShadowRoot };
  const shadowHostForm = {
    tagName: "FORM",
    querySelectorAll: (selector) =>
      selector === "input" ? [lightUser] : selector === "*" ? [pwHost] : [],
  };
  lightUser.form = shadowHostForm;
  assert.equal(isEditableElement(lightUser), false);

  // Input inside an open shadow root whose enclosing <form> is across the shadow boundary.
  const innerUser = makeInput({ attrs: { type: "text", name: "f1" } });
  const lightPw = makeInput({ attrs: { type: "password", name: "f2" } });
  const outerForm = {
    tagName: "FORM",
    parentElement: null,
    querySelectorAll: (selector) =>
      selector === "input" ? [lightPw] : selector === "*" ? [userHost] : [],
  };
  const userHost = {
    parentElement: outerForm,
    shadowRoot: null,
  };
  const userShadow = {
    host: userHost,
    querySelectorAll: (selector) => (selector === "input" ? [innerUser] : []),
  };
  userHost.shadowRoot = userShadow;
  innerUser.form = null;
  innerUser.parentElement = null;
  innerUser.getRootNode = () => userShadow;
  assert.equal(isEditableElement(innerUser), false);

  // Revealed password inside a shadow root stays excluded for sibling inputs.
  sandbox.__lexiconEditable.markPasswordInputs(pwShadowRoot);
  shadowPw.getAttribute = (name) => (String(name).toLowerCase() === "type" ? "text" : null);
  shadowPw.type = "text";
  assert.equal(isEditableElement(lightUser), false);

  // Explicit form="missing" disassociates an input from an outer small auth form.
  const disassociated = makeInput({
    attrs: { type: "text", form: "missing", name: "notes" },
  });
  const parentSmallForm = {
    tagName: "FORM",
    querySelectorAll: (selector) => (selector === "input" ? [lightPw] : []),
  };
  disassociated.form = null;
  disassociated.parentElement = parentSmallForm;
  disassociated.getRootNode = () => ({ getElementById: () => null, querySelectorAll: () => [] });
  assert.equal(isEditableElement(disassociated), true);

  // Clobbered form.elements (an <input name="elements">) does not crash or bypass detection.
  const clobberedUser = makeInput({ attrs: { type: "text", name: "f1" } });
  const clobberedElements = makeInput({ attrs: { type: "password", name: "elements" } });
  const clobberedForm = {
    tagName: "FORM",
    elements: clobberedElements,
    querySelectorAll: (selector) =>
      selector === "input" ? [clobberedUser, clobberedElements] : [],
  };
  clobberedUser.form = clobberedForm;
  assert.equal(isEditableElement(clobberedUser), false);
});

test("isEditableElement excludes formless open shadow-root auth cards but allows 4+ field shadow roots", () => {
  const loginUser = makeInput({ attrs: { type: "text", name: "f1" } });
  const loginPw = makeInput({ attrs: { type: "password", name: "f2" } });
  const loginCardHost = { parentElement: null };
  const loginShadow = {
    host: loginCardHost,
    querySelectorAll: (selector) => (selector === "input" ? [loginUser, loginPw] : []),
  };
  loginUser.form = null;
  loginUser.getRootNode = () => loginShadow;
  assert.equal(isEditableElement(loginUser), false);

  const loginNotes = makeMultiline("TEXTAREA", {
    props: { form: null, getRootNode: () => loginShadow },
  });
  assert.equal(isEditableElement(loginNotes), false);

  // 4-field formless shadow root remains editable.
  const p1 = makeInput({ attrs: { type: "text", name: "display" } });
  const p2 = makeInput({ attrs: { type: "email", name: "email" } });
  const p3 = makeInput({ attrs: { type: "password", name: "pw" } });
  const p4 = makeInput({ attrs: { type: "text", name: "location" } });
  const profileHost = { parentElement: null };
  const profileShadow = {
    host: profileHost,
    querySelectorAll: (selector) => (selector === "input" ? [p1, p2, p3, p4] : []),
  };
  p1.form = null;
  p1.getRootNode = () => profileShadow;
  assert.equal(isEditableElement(p1), true);

  // Unrelated light-DOM document with a password input must not exclude a standalone input.
  const docWithPw = {
    querySelectorAll: (selector) => (selector === "input" ? [loginPw] : []),
  };
  const standalone = makeInput({ attrs: { type: "text", name: "comment" } });
  standalone.form = null;
  standalone.getRootNode = () => docWithPw;
  assert.equal(isEditableElement(standalone), true);
});

test("isEditableElement excludes textarea and contenteditable in small auth forms without blocking 4+ field forms", () => {
  const pw = makeInput({ attrs: { type: "password", name: "f2" } });
  const user = makeInput({ attrs: { type: "text", name: "f1" } });
  const email = makeInput({ attrs: { type: "email", name: "email" } });

  const taSmall = makeMultiline("TEXTAREA");
  const taSmallForm = {
    tagName: "FORM",
    querySelectorAll: (selector) =>
      selector === "input"
        ? [user, pw]
        : selector === "textarea"
          ? [taSmall]
          : [],
  };
  taSmall.form = taSmallForm;
  assert.equal(isEditableElement(taSmall), false);

  const ceSmall = makeMultiline("DIV", { attrs: { contenteditable: "true" } });
  const ceSmallForm = {
    tagName: "FORM",
    querySelectorAll: (selector) =>
      selector === "input"
        ? [user, pw]
        : selector === "[contenteditable]"
          ? [ceSmall]
          : [],
  };
  ceSmall.parentElement = ceSmallForm;
  ceSmall.closest = (selector) => (selector === "form" ? ceSmallForm : null);
  assert.equal(isEditableElement(ceSmall), false);

  // Helper textarea and nested contenteditable child do not push count past 3.
  const helperTa = makeMultiline("TEXTAREA", { attrs: { "aria-hidden": "true" } });
  const nestedCe = makeMultiline("SPAN", {
    attrs: { contenteditable: "true" },
    props: { parentElement: { isContentEditable: true } },
  });
  const paddedSmallForm = {
    tagName: "FORM",
    querySelectorAll: (selector) =>
      selector === "input"
        ? [user, pw]
        : selector === "textarea"
          ? [taSmall, helperTa]
          : selector === "[contenteditable]"
            ? [nestedCe]
            : [],
  };
  taSmall.form = paddedSmallForm;
  assert.equal(isEditableElement(taSmall), false);

  // 3 inputs (including password) + 1 textarea = 4 fields -> remains editable.
  const bioTa = makeMultiline("TEXTAREA");
  const profileForm = {
    tagName: "FORM",
    querySelectorAll: (selector) =>
      selector === "input"
        ? [user, email, pw]
        : selector === "textarea"
          ? [bioTa]
          : [],
  };
  bioTa.form = profileForm;
  assert.equal(isEditableElement(bioTa), true);

  // 3 inputs (including password) + 1 root contenteditable = 4 fields -> remains editable.
  const bioCe = makeMultiline("DIV", { attrs: { contenteditable: "true" } });
  const ceProfileForm = {
    tagName: "FORM",
    querySelectorAll: (selector) =>
      selector === "input"
        ? [user, email, pw]
        : selector === "[contenteditable]"
          ? [bioCe]
          : [],
  };
  bioCe.parentElement = ceProfileForm;
  bioCe.closest = (selector) => (selector === "form" ? ceProfileForm : null);
  assert.equal(isEditableElement(bioCe), true);

  // Standalone textarea outside any form stays editable.
  const outsideTa = makeMultiline("TEXTAREA", {
    props: { form: null, closest: () => null },
  });
  assert.equal(isEditableElement(outsideTa), true);
});

test("isEditableElement handles aria-hidden case, nested formless shadow cards, [form] tag filtering, and contenteditable tokens", () => {
  const pw = makeInput({ attrs: { type: "password", name: "f2" } });
  const user = makeInput({ attrs: { type: "text", name: "f1" } });

  // Uppercase/spaced aria-hidden textareas do not inflate visibleCount.
  const ta1 = makeMultiline("TEXTAREA", { attrs: { "aria-hidden": "TRUE" } });
  const ta2 = makeMultiline("TEXTAREA", { attrs: { "aria-hidden": " true " } });
  const ariaHiddenForm = {
    tagName: "FORM",
    querySelectorAll: (selector) =>
      selector === "input" ? [user, pw] : selector === "textarea" ? [ta1, ta2] : [],
  };
  user.form = ariaHiddenForm;
  assert.equal(isEditableElement(user), false);

  // Nested child shadow roots inside a formless <login-card> shadow root are excluded.
  const nestedUser = makeInput({ attrs: { type: "text", name: "u" } });
  const nestedPw = makeInput({ attrs: { type: "password", name: "p" } });
  const cardHost = { parentElement: null, getRootNode: () => fakeDoc };
  const userHost = { parentElement: null };
  const pwHost = { parentElement: null };
  const userShadow = {
    host: userHost,
    querySelectorAll: (selector) => (selector === "input" ? [nestedUser] : []),
  };
  const pwShadow = {
    host: pwHost,
    querySelectorAll: (selector) => (selector === "input" ? [nestedPw] : []),
  };
  const cardShadow = {
    host: cardHost,
    querySelectorAll: (selector) => (selector === "*" ? [userHost, pwHost] : []),
  };
  userHost.shadowRoot = userShadow;
  userHost.getRootNode = () => cardShadow;
  pwHost.shadowRoot = pwShadow;
  pwHost.getRootNode = () => cardShadow;
  nestedUser.form = null;
  nestedUser.getRootNode = () => userShadow;
  assert.equal(isEditableElement(nestedUser), false);

  // Nested child shadow root inside a 4+ field outer shadow root stays editable.
  const extra1 = makeInput({ attrs: { type: "text", name: "e1" } });
  const extra2 = makeInput({ attrs: { type: "email", name: "e2" } });
  const wideCardShadow = {
    host: cardHost,
    querySelectorAll: (selector) =>
      selector === "input"
        ? [extra1, extra2]
        : selector === "*"
          ? [userHost, pwHost]
          : [],
  };
  userHost.getRootNode = () => wideCardShadow;
  pwHost.getRootNode = () => wideCardShadow;
  assert.equal(isEditableElement(nestedUser), true);

  // <div form="login" contenteditable="true"> must not inflate visibleCount via [form] lookup.
  const fakeDiv1 = makeMultiline("DIV", { attrs: { form: "login-div", contenteditable: "true" } });
  const fakeDiv2 = makeMultiline("DIV", { attrs: { form: "login-div", contenteditable: "true" } });
  const loginDivRoot = {
    querySelectorAll: (selector) => (selector === "[form]" ? [fakeDiv1, fakeDiv2] : []),
  };
  const loginDivForm = {
    tagName: "FORM",
    getAttribute: (name) => (String(name).toLowerCase() === "id" ? "login-div" : null),
    getRootNode: () => loginDivRoot,
    querySelectorAll: (selector) => (selector === "input" ? [user, pw] : []),
  };
  user.form = loginDivForm;
  assert.equal(isEditableElement(user), false);

  // <div id="not-a-form"> targeted by form="not-a-form" is not treated as a <form>.
  const notFormTarget = {
    tagName: "DIV",
    querySelectorAll: (selector) => (selector === "input" ? [user, pw] : []),
  };
  const targetUser = makeInput({ attrs: { type: "text", form: "not-a-form", name: "x" } });
  targetUser.form = null;
  targetUser.getRootNode = () => ({
    getElementById: (id) => (id === "not-a-form" ? notFormTarget : null),
  });
  assert.equal(isEditableElement(targetUser), true);

  // CSS-special characters in form id work without selector interpolation errors.
  const specialId = 'a"b]';
  const specialUser = makeInput({ attrs: { type: "text", form: specialId, name: "s1" } });
  const specialPw = makeInput({ attrs: { type: "password", form: specialId, name: "s2" } });
  const specialRoot = {
    querySelectorAll: (selector) => (selector === "[form]" ? [specialUser, specialPw] : []),
  };
  const specialForm = {
    tagName: "FORM",
    getAttribute: (name) => (String(name).toLowerCase() === "id" ? specialId : null),
    getRootNode: () => specialRoot,
    querySelectorAll: () => [],
  };
  specialUser.form = specialForm;
  assert.equal(isEditableElement(specialUser), false);

  // Invalid contenteditable values ("inherit", "banana") do not inflate visibleCount.
  const badCe1 = makeMultiline("DIV", { attrs: { contenteditable: "inherit" } });
  const badCe2 = makeMultiline("DIV", { attrs: { contenteditable: "banana" } });
  const badCeForm = {
    tagName: "FORM",
    querySelectorAll: (selector) =>
      selector === "input"
        ? [user, pw]
        : selector === "[contenteditable]"
          ? [badCe1, badCe2]
          : [],
  };
  user.form = badCeForm;
  assert.equal(isEditableElement(user), false);

  // Valid contenteditable="" and "plaintext-only" count toward the 4-field threshold.
  const goodCe1 = makeMultiline("DIV", { attrs: { contenteditable: "" } });
  const goodCe2 = makeMultiline("DIV", { attrs: { contenteditable: "plaintext-only" } });
  const goodCeForm = {
    tagName: "FORM",
    querySelectorAll: (selector) =>
      selector === "input"
        ? [user, pw]
        : selector === "[contenteditable]"
          ? [goodCe1, goodCe2]
          : [],
  };
  user.form = goodCeForm;
  assert.equal(isEditableElement(user), true);

  // Verbatim whitespace id/form matching: padded form=" login " does not match id="login",
  // while form="login " matches id="login ".
  const paddedPw = makeInput({ attrs: { type: "password", form: " login ", name: "p" } });
  const exactWsPw = makeInput({ attrs: { type: "password", form: "login ", name: "p2" } });
  const cleanUser = makeInput({ attrs: { type: "text", name: "u" } });
  const wsRoot = {
    querySelectorAll: (selector) => (selector === "[form]" ? [paddedPw] : []),
  };
  const cleanForm = {
    tagName: "FORM",
    getAttribute: (name) => (String(name).toLowerCase() === "id" ? "login" : null),
    getRootNode: () => wsRoot,
    querySelectorAll: (selector) => (selector === "input" ? [cleanUser] : []),
  };
  cleanUser.form = cleanForm;
  assert.equal(isEditableElement(cleanUser), true);

  const exactWsRoot = {
    querySelectorAll: (selector) => (selector === "[form]" ? [exactWsPw] : []),
  };
  const exactWsForm = {
    tagName: "FORM",
    getAttribute: (name) => (String(name).toLowerCase() === "id" ? "login " : null),
    getRootNode: () => exactWsRoot,
    querySelectorAll: (selector) => (selector === "input" ? [cleanUser] : []),
  };
  cleanUser.form = exactWsForm;
  assert.equal(isEditableElement(cleanUser), false);
});


