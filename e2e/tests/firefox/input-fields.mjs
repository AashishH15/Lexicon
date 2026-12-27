import assert from "node:assert/strict";
import {
  FIXTURE_HOST,
  clickAt,
  findNodesByClass,
  findShadowNodes,
  findVisibleNodes,
  moveTo,
  navigateTo,
  waitForCondition,
  waitForVisibleNode,
} from "./harness.mjs";

const TYPO_MATCH = [
  {
    token: "errror",
    message: "Possible spelling mistake found.",
    replacements: ["error"],
    category: "TYPOS",
  },
];

export async function runInputFieldsSuite(env) {
  const { browser, proxy, context } = env;
  proxy.reset();
  proxy.setGrammarMatches(TYPO_MATCH);

  // 1. Single-line <input type="text"> alignment (6px right inset, vertically centered, panel above field).
  proxy.setRoute(
    "/ff-input-align.html",
    `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  body { margin: 0; padding: 240px 60px; font: 15px/1.4 system-ui, sans-serif; }
  #subject { width: 420px; height: 38px; padding: 0 12px; box-sizing: border-box; }
</style>
</head>
<body>
  <input id="subject" type="text" />
  <div id="log" data-count="0"></div>
  <script>
    const input = document.getElementById("subject");
    const log = document.getElementById("log");
    input.addEventListener("input", () => {
      log.dataset.count = String(Number(log.dataset.count) + 1);
    });
  </script>
</body>
</html>`,
  );

  await navigateTo(browser, context, `http://${FIXTURE_HOST}/ff-input-align.html`);
  const subject = await browser.$("#subject");
  await subject.click();
  await subject.addValue("Subject errror line");
  const subjectBox = await browser.executeScript(
    `const r = document.getElementById("subject").getBoundingClientRect();
     return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };`,
    [],
  );

  const sq = await waitForVisibleNode(browser, context, "lexicon-squiggle");
  assert.ok(sq.box.left >= subjectBox.left - 0.5, "squiggle left inside input");
  assert.ok(sq.box.right <= subjectBox.right + 0.5, "squiggle right inside input");

  const badge = await waitForVisibleNode(
    browser,
    context,
    "badge",
    (n) => n.attributes["data-lex-status"] === "issues",
  );
  assert.equal(badge.shadowMode, "closed");
  assert.ok(
    Math.abs(badge.box.right - (subjectBox.right - 6)) <= 1.5,
    `badge right inset expected ~6px, got ${subjectBox.right - badge.box.right}`,
  );
  assert.ok(
    Math.abs(badge.box.y - (subjectBox.top + subjectBox.height / 2)) <= 1.5,
    `badge should be vertically centered inside input`,
  );

  await clickAt(browser, [badge.box.x, badge.box.y]);
  const panel = await waitForVisibleNode(browser, context, "panel");
  assert.ok(panel.box.bottom <= subjectBox.top - 7, "single-line panel must lift above field");
  const applyBtn = await waitForVisibleNode(browser, context, "apply");
  await clickAt(browser, [applyBtn.box.x, applyBtn.box.y]);
  await waitForCondition(
    async () => (await subject.getValue()) === "Subject error line",
    "single-line input fix applied",
  );
  const inputEvents = await browser.executeScript(
    `return Number(document.getElementById("log").dataset.count);`,
    [],
  );
  assert.ok(inputEvents > 0, "applying fix must fire input event");
  console.log("[firefox] #75 single-line alignment, panel lift, and apply passed.");

  // 2. Horizontal scroll clipping, off-screen match scroll-into-view, hide multi-line Tone tools.
  proxy.setGrammarMatches([
    { token: "starttt", message: "Leading typo.", replacements: ["Start"], category: "TYPOS" },
    { token: "enddd", message: "Trailing typo.", replacements: ["end"], category: "TYPOS" },
  ]);
  proxy.setRoute(
    "/ff-input-scroll.html",
    `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  body { margin: 0; padding: 260px 60px; font: 15px/1.4 system-ui, sans-serif; }
  #title {
    width: 280px; height: 38px; padding: 0 12px;
    border: 1px solid #cbd5e1; border-radius: 6px;
    font: 15px/1.2 system-ui, sans-serif; box-sizing: border-box;
  }
</style>
</head>
<body>
  <input id="title" type="text" value="starttt wording in the middle of a very long single line heading right before enddd" />
</body>
</html>`,
  );

  await navigateTo(browser, context, `http://${FIXTURE_HOST}/ff-input-scroll.html`);
  const bounds = await browser.executeScript(
    `const el = document.getElementById("title");
     el.focus();
     const r = el.getBoundingClientRect();
     const cs = getComputedStyle(el);
     return {
       left: r.left + (parseFloat(cs.borderLeftWidth) || 0) + (parseFloat(cs.paddingLeft) || 0),
       right: r.right - (parseFloat(cs.borderRightWidth) || 0) - (parseFloat(cs.paddingRight) || 0),
     };`,
    [],
  );
  await waitForCondition(
    async () => (await findVisibleNodes(browser, context, "lexicon-squiggle")).length === 1,
    "exactly one visible squiggle at scrollLeft=0",
  );
  const [leadSq] = await findVisibleNodes(browser, context, "lexicon-squiggle");
  assert.ok(leadSq.box.left >= bounds.left - 0.5 && leadSq.box.right <= bounds.right + 0.5);

  const [scrollBadge] = await findVisibleNodes(browser, context, "badge");
  await clickAt(browser, [scrollBadge.box.x, scrollBadge.box.y]);
  const rows = await waitForCondition(async () => {
    const found = await findVisibleNodes(browser, context, "row");
    return found.length === 2 ? found : null;
  }, "two match rows in panel");
  await clickAt(browser, [rows[1].box.x, rows[1].box.y]);
  await waitForCondition(
    async () =>
      (await browser.executeScript(`return document.getElementById("title").scrollLeft;`, [])) > 0,
    "input to scroll horizontally to trailing match",
  );
  await waitForCondition(async () => {
    const list = await findVisibleNodes(browser, context, "lexicon-squiggle");
    return (
      list.length >= 1 &&
      list.every((s) => s.box.left >= bounds.left - 0.5 && s.box.right <= bounds.right + 0.5)
    );
  }, "all visible squiggles to stay clipped inside scrolled input");

  // Close panel and check Tone dropdown excludes multi-line structure tools.
  const closeBtn = await waitForVisibleNode(browser, context, "close");
  await clickAt(browser, [closeBtn.box.x, closeBtn.box.y]);
  await moveTo(browser, [scrollBadge.box.x, scrollBadge.box.y]);
  const aiTrigger = await waitForVisibleNode(browser, context, "ai-trigger");
  await clickAt(browser, [aiTrigger.box.x, aiTrigger.box.y]);
  await waitForVisibleNode(browser, context, "ai-controls");
  const optionNodes = await findShadowNodes(
    browser,
    context,
    (node) => node.value?.localName === "option",
  );
  const optionValues = optionNodes.map((n) => n.attributes.value).filter(Boolean);
  for (const expected of ["Rewrite", "Friendly", "Express in English"]) {
    assert.ok(optionValues.includes(expected), `expected AI option ${expected}`);
  }
  for (const hidden of ["Summary", "Key Points", "List", "Table"]) {
    assert.ok(!optionValues.includes(hidden), `multi-line option ${hidden} must be hidden on <input>`);
  }
  console.log("[firefox] #75 horizontal scroll clipping and Tone tool filtering passed.");

  // 3. React-style controlled single-line input apply via native HTMLInputElement value setter.
  proxy.setGrammarMatches(TYPO_MATCH);
  proxy.setRoute(
    "/ff-controlled.html",
    `<!doctype html>
<html>
<head><meta charset="utf-8" /><style>#react-subject{width:420px;height:38px;padding:0 12px;box-sizing:border-box}</style></head>
<body>
  <input id="react-subject" type="text" />
  <div id="state-mirror"></div>
  <script>
    const input = document.getElementById("react-subject");
    const mirror = document.getElementById("state-mirror");
    const nativeDesc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
    let reactState = "Controlled errror title";
    let trackerValue = reactState;
    nativeDesc.set.call(input, reactState);
    mirror.textContent = reactState;
    Object.defineProperty(input, "value", {
      get() { return nativeDesc.get.call(this); },
      set(next) { trackerValue = String(next); nativeDesc.set.call(this, next); },
    });
    input.addEventListener("input", () => {
      const current = nativeDesc.get.call(input);
      if (current === trackerValue) {
        nativeDesc.set.call(input, reactState);
        return;
      }
      trackerValue = current;
      reactState = current;
      mirror.textContent = reactState;
    });
  </script>
</body>
</html>`,
  );
  await navigateTo(browser, context, `http://${FIXTURE_HOST}/ff-controlled.html`);
  await browser.executeScript(`document.getElementById("react-subject").focus();`, []);
  const ctrlBadge = await waitForVisibleNode(browser, context, "badge");
  await clickAt(browser, [ctrlBadge.box.x, ctrlBadge.box.y]);
  const ctrlApply = await waitForVisibleNode(browser, context, "apply");
  await clickAt(browser, [ctrlApply.box.x, ctrlApply.box.y]);
  await waitForCondition(
    async () =>
      (await browser.executeScript(
        `return document.getElementById("state-mirror").textContent;`,
        [],
      )) === "Controlled error title",
    "controlled input React state mirror updated",
  );
  assert.equal(await (await browser.$("#react-subject")).getValue(), "Controlled error title");
  console.log("[firefox] #75 React-style controlled input native setter apply passed.");

  // 4. Sensitive, non-text, short, narrow, and revealed-password exclusions.
  proxy.clearRequests();
  proxy.setRoute(
    "/ff-sensitive.html",
    `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  body { margin: 0; padding: 20px; display: flex; flex-direction: column; gap: 6px; }
  input { width: 320px; height: 36px; box-sizing: border-box; }
  #narrow { width: 140px; }
  #tiny { height: 20px; }
</style>
</head>
<body>
  <input id="pw" type="password" value="SEN_PW errror" />
  <button id="toggle-pw" type="button">Show</button>
  <input id="email" type="email" value="SEN_EMAIL errror" />
  <input id="search" type="search" value="SEN_SEARCH errror" />
  <input id="empty-type" type="" value="SEN_EMPTY_TYPE errror" />
  <input id="ro" type="text" readonly value="SEN_RO errror" />
  <input id="dis" type="text" disabled value="SEN_DIS errror" />
  <input id="list-el" type="text" list="opts" value="SEN_LIST errror" />
  <datalist id="opts"><option value="alpha"></option></datalist>
  <input id="attr-api" type="text" name="api_key" value="SEN_API errror" />
  <input id="attr-pin1" type="text" name="PIN1" value="SEN_PIN1 errror" />
  <input id="attr-otp1" type="text" name="OTP1" value="SEN_OTP1 errror" />
  <form id="login-form">
    <input id="login-user" type="text" name="f1" value="SEN_FORM_USER errror" />
    <input id="login-pw" type="password" name="f2" value="SEN_FORM_PW errror" />
  </form>
  <input id="short-max" type="text" maxlength="6" value="SEN_MX" />
  <input id="narrow" type="text" value="SEN_NARROW errror" />
  <input id="tiny" type="text" value="SEN_TINY errror" />
  <input id="draft-title" type="text" value="Flip target errror line" />
  <script>
    document.getElementById("toggle-pw").addEventListener("click", () => {
      document.getElementById("pw").type = "text";
    });
  </script>
</body>
</html>`,
  );
  await navigateTo(browser, context, `http://${FIXTURE_HOST}/ff-sensitive.html`);
  await waitForVisibleNode(browser, context, "badge");
  // Flip eligible input to password -> badge & squiggles vanish.
  await browser.executeScript(
    `document.getElementById("draft-title").type = "password";`,
    [],
  );
  await waitForCondition(
    async () =>
      (await findVisibleNodes(browser, context, "badge")).length === 0 &&
      (await findNodesByClass(browser, context, "lexicon-squiggle")).length === 0,
    "badge and squiggles cleared after flipping input to password",
  );
  // Reveal password and focus sensitive inputs.
  await (await browser.$("#toggle-pw")).click();
  for (const sel of ["#pw", "#email", "#search", "#empty-type", "#list-el", "#attr-api", "#attr-pin1", "#attr-otp1", "#login-user", "#short-max", "#narrow", "#tiny"]) {
    await browser.executeScript(`document.querySelector(${JSON.stringify(sel)}).focus();`, []);
    // Alt+Shift+L must still respect security exclusions.
    await browser.performActions([
      {
        type: "key",
        id: "kb",
        actions: [
          { type: "keyDown", value: "\uE00A" },
          { type: "keyDown", value: "\uE008" },
          { type: "keyDown", value: "l" },
          { type: "keyUp", value: "l" },
          { type: "keyUp", value: "\uE008" },
          { type: "keyUp", value: "\uE00A" },
        ],
      },
    ]);
  }
  await new Promise((r) => setTimeout(r, 900));
  for (const req of proxy.daemonRequests.filter((r) => r.path === "/grammar/check")) {
    const text = String(req.body?.text || "");
    assert.ok(!text.includes("SEN_"), `Sensitive input text leaked to /grammar/check: ${text}`);
  }
  assert.equal((await findVisibleNodes(browser, context, "badge")).length, 0);
  assert.equal((await findNodesByClass(browser, context, "lexicon-squiggle")).length, 0);
  console.log("[firefox] #75 sensitive, non-text, PIN1/OTP1, short, narrow, and revealed-password exclusions passed.");

  // 5. Mid-flight discard when <input> becomes password during /grammar/check.
  let markStarted;
  let releaseGate;
  const started = new Promise((r) => {
    markStarted = r;
  });
  const gatePromise = new Promise((r) => {
    releaseGate = r;
  });
  proxy.setGrammarGate({ onStart: () => markStarted(), promise: gatePromise });
  proxy.setRoute(
    "/ff-inflight.html",
    `<!doctype html><html><head><meta charset="utf-8" /><style>input{width:380px;height:38px;box-sizing:border-box}</style></head>
<body><input id="subject-race" type="text" value="Inflight errror check line" /></body></html>`,
  );
  await navigateTo(browser, context, `http://${FIXTURE_HOST}/ff-inflight.html`);
  await browser.executeScript(`document.getElementById("subject-race").focus();`, []);
  await started;
  await browser.executeScript(`document.getElementById("subject-race").type = "password";`, []);
  releaseGate();
  proxy.setGrammarGate(null);
  await new Promise((r) => setTimeout(r, 500));
  assert.equal((await findVisibleNodes(browser, context, "badge")).length, 0);
  assert.equal((await findNodesByClass(browser, context, "lexicon-squiggle")).length, 0);
  console.log("[firefox] #75 mid-flight discard on password mutation passed.");
}
