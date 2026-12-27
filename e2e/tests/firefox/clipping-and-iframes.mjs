import assert from "node:assert/strict";
import {
  CROSS_ORIGIN_PORT,
  FIXTURE_HOST,
  FIXTURE_URL,
  clickAt,
  closeToolbarPopup,
  evalNode,
  evalPopup,
  findNodesByClass,
  findVisibleNodes,
  inChrome,
  listBrowsingContexts,
  navigateTo,
  openToolbarPopup,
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

async function auditClosedPanelContrast(browser, context, label, report) {
  const panels = await findVisibleNodes(browser, context, "panel");
  assert.ok(panels.length > 0, `expected open .panel for ${label}`);
  const result = await evalNode(
    browser,
    context,
    panels[0].sharedId,
    `(panel) => {
      const win = panel.ownerDocument.defaultView;
      const clamp01 = (n) => Math.max(0, Math.min(1, n));
      const parseColor = (raw) => {
        if (!raw) return null;
        const s = String(raw).trim().toLowerCase();
        if (s === "transparent") return [0, 0, 0, 0];
        const m = s.match(/^rgba?\\(\\s*([\\d.]+)[,\\s]+([\\d.]+)[,\\s]+([\\d.]+)(?:\\s*[,/]\\s*([\\d.]+%?))?\\s*\\)$/);
        if (!m) return null;
        const a = m[4] === undefined ? 1 : m[4].endsWith("%") ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
        return [Number(m[1]), Number(m[2]), Number(m[3]), clamp01(a)];
      };
      const blend = (fg, bg) => {
        const a = fg[3] + bg[3] * (1 - fg[3]);
        if (a <= 0) return [0, 0, 0, 0];
        return [
          (fg[0] * fg[3] + bg[0] * bg[3] * (1 - fg[3])) / a,
          (fg[1] * fg[3] + bg[1] * bg[3] * (1 - fg[3])) / a,
          (fg[2] * fg[3] + bg[2] * bg[3] * (1 - fg[3])) / a,
          a,
        ];
      };
      const lum = (rgb) => {
        const ch = (v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
        return 0.2126 * ch(rgb[0]) + 0.7152 * ch(rgb[1]) + 0.0722 * ch(rgb[2]);
      };
      const cr = (a, b) => {
        const l1 = lum(a), l2 = lum(b);
        return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
      };
      const bgOf = (el) => {
        const chain = [];
        let cur = el;
        while (cur && cur !== panel.parentNode && cur.nodeType === 1) {
          chain.push(cur);
          cur = cur.parentElement;
        }
        chain.reverse();
        let acc = [255, 255, 255, 1];
        for (const n of chain) {
          const c = parseColor(win.getComputedStyle(n).backgroundColor);
          if (c && c[3] > 0) acc = blend(c, acc);
        }
        return acc;
      };
      const failures = [];
      const pr = panel.getBoundingClientRect();
      const overflow = [];
      if (pr.left < -1 || pr.top < -1 || pr.right > win.innerWidth + 1 || pr.bottom > win.innerHeight + 1) {
        overflow.push({ selector: ".panel", reason: "out-of-viewport", pr });
      }
      for (const el of panel.querySelectorAll("*")) {
        if (el.disabled || el.hidden || el.getAttribute("aria-hidden") === "true") continue;
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) continue;
        const cs = win.getComputedStyle(el);
        if (cs.display === "none" || cs.visibility === "hidden" || parseFloat(cs.opacity) === 0) continue;
        if (el.tagName === "BUTTON" && (r.right > pr.right + 1.5 || r.left < pr.left - 1.5)) {
          overflow.push({ selector: el.className || el.tagName, reason: "clipped-in-panel" });
        }
        let text = "";
        for (const ch of el.childNodes) {
          if (ch.nodeType === 3 && ch.nodeValue.trim()) { text = ch.nodeValue.trim(); break; }
        }
        if (!text) continue;
        const bg = bgOf(el);
        const fgRaw = parseColor(cs.color);
        if (!fgRaw) continue;
        const fg = blend(fgRaw, bg);
        const ratio = cr(fg, bg);
        const size = parseFloat(cs.fontSize) || 14;
        const weight = parseInt(cs.fontWeight, 10) || 400;
        const req = size >= 24 || (size >= 18.66 && weight >= 700) ? 3.0 : 4.5;
        if (ratio + 0.01 < req) {
          failures.push({
            selector: el.tagName.toLowerCase() + (el.className ? "." + String(el.className).trim().replace(/\\s+/g, ".") : ""),
            text: text.slice(0, 32),
            ratio: Number(ratio.toFixed(2)),
            required: req,
          });
        }
      }
      return JSON.stringify({ failures, overflow });
    }`,
  );
  if (result.failures.length || result.overflow.length) {
    report.push({ label, ...result });
  }
}

export async function runClippingAndIframesSuite(env) {
  const { browser, proxy, context } = env;
  const invariantIssues = [];
  proxy.reset();
  proxy.setGrammarMatches(TYPO_MATCH);

  // 1. #83 Ancestor badge clipping (overflow:auto, overflow:hidden, nested, sliver hide, collapse-to-0 recovery).
  proxy.setRoute(
    "/ff-clipping.html",
    `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  body { margin: 0; padding: 20px; font: 14px/24px system-ui, sans-serif; }
  .wrap { width: 460px; height: 150px; overflow: auto; border: 2px solid #2563eb; margin-bottom: 18px; }
  .outer-hidden { width: 400px; height: 140px; overflow: hidden; border: 2px solid #7c3aed; }
  .inner-auto { width: 520px; height: 220px; overflow: auto; border: 2px solid #059669; }
  #ce-auto { width: 600px; min-height: 360px; padding: 12px; }
  #ta-auto { display: block; width: 520px; height: 280px; padding: 12px; box-sizing: border-box; resize: both; }
  #ce-nested { width: 560px; min-height: 340px; padding: 12px; }
  .spacer { height: 260px; }
</style>
</head>
<body>
  <div id="wrap-ce" class="wrap">
    <div id="ce-auto" contenteditable="true">Opening errror line inside tall and wide contenteditable.<div class="spacer"></div>Bottom line.</div>
    <div class="spacer"></div>
  </div>
  <div id="wrap-ta" class="wrap">
    <textarea id="ta-auto">Textarea errror line inside overflow container.</textarea>
  </div>
  <div id="outer-hidden" class="outer-hidden">
    <div id="inner-auto" class="inner-auto">
      <div id="ce-nested" contenteditable="true">Nested errror line inside overflow:auto within overflow:hidden.<div class="spacer"></div>Bottom nested line.</div>
    </div>
  </div>
</body>
</html>`,
  );

  const innerBox = (sel) =>
    browser.executeScript(
      `const el = document.querySelector(${JSON.stringify(sel)});
       const r = el.getBoundingClientRect();
       const cs = getComputedStyle(el);
       const bl = parseFloat(cs.borderLeftWidth) || 0;
       const bt = parseFloat(cs.borderTopWidth) || 0;
       return { left: r.left + bl, top: r.top + bt, right: r.left + bl + el.clientWidth, bottom: r.top + bt + el.clientHeight };`,
      [],
    );

  const badgeIn = async (rect) => {
    const badges = await findVisibleNodes(browser, context, "badge");
    return (
      badges.find(
        (b) => b.box.x >= rect.left && b.box.x <= rect.right && b.box.y >= rect.top && b.box.y <= rect.bottom,
      ) || null
    );
  };

  await navigateTo(browser, context, `http://${FIXTURE_HOST}/ff-clipping.html`);
  await (await browser.$("#ce-auto")).click();
  await (await browser.$("#ta-auto")).click();
  await (await browser.$("#ce-nested")).click();
  await browser.executeScript(
    `for (const sel of ["#wrap-ce", "#wrap-ta", "#inner-auto"]) {
       const el = document.querySelector(sel);
       el.scrollTop = 0; el.scrollLeft = 0;
     }`,
    [],
  );
  await waitForCondition(
    async () => (await findVisibleNodes(browser, context, "badge")).length === 3,
    "three clipped badges visible",
  );
  const ceWrap = await innerBox("#wrap-ce");
  await waitForCondition(async () => {
    const b = await badgeIn(ceWrap);
    return b && b.box.right <= ceWrap.right - 3.5 && b.box.bottom <= ceWrap.bottom - 3.5;
  }, "contenteditable badge clamped inside overflow:auto");

  // Sliver hide -> collapse to 0 -> recover.
  await browser.executeScript(
    `const wrap = document.querySelector("#wrap-ce");
     const ce = document.querySelector("#ce-auto");
     wrap.scrollTop = ce.offsetHeight - 14;`,
    [],
  );
  await waitForCondition(async () => (await badgeIn(ceWrap)) === null, "badge hides at 14px sliver");
  await browser.executeScript(
    `const wrap = document.querySelector("#wrap-ce");
     wrap.scrollTop = 0; wrap.style.height = "0px"; wrap.style.borderWidth = "0px";`,
    [],
  );
  await waitForCondition(async () => (await badgeIn(ceWrap)) === null, "badge hides when collapsed to 0px");
  await browser.executeScript(
    `const wrap = document.querySelector("#wrap-ce");
     wrap.style.height = "150px"; wrap.style.borderWidth = "2px";`,
    [],
  );
  await waitForCondition(async () => {
    const b = await badgeIn(ceWrap);
    return b && b.box.right <= ceWrap.right - 3.5 && b.box.bottom <= ceWrap.bottom - 3.5;
  }, "badge recovers after container expands");

  // Nested overflow:auto within overflow:hidden.
  const outer = await innerBox("#outer-hidden");
  const innerAuto = await innerBox("#inner-auto");
  const inter = {
    left: Math.max(outer.left, innerAuto.left),
    top: Math.max(outer.top, innerAuto.top),
    right: Math.min(outer.right, innerAuto.right),
    bottom: Math.min(outer.bottom, innerAuto.bottom),
  };
  const nestedBadge = await waitForCondition(() => badgeIn(inter), "nested badge inside intersection");
  assert.ok(nestedBadge.box.right <= inter.right - 3.5 && nestedBadge.box.bottom <= inter.bottom - 3.5);

  // Scrolled overflow:auto textarea hides orphaned squiggles above the container border.
  const taWrap = await innerBox("#wrap-ta");
  const sqBeforeTaScroll = await waitForCondition(async () => {
    const sqs = await findVisibleNodes(browser, context, "lexicon-squiggle");
    return sqs.some((s) => s.box.y >= taWrap.top && s.box.y <= taWrap.bottom)
      ? sqs.length
      : null;
  }, "textarea squiggle visible inside #wrap-ta");
  await browser.executeScript(
    `document.querySelector("#wrap-ta").scrollTop = 120;`,
    [],
  );
  await waitForCondition(async () => {
    const sqs = await findVisibleNodes(browser, context, "lexicon-squiggle");
    return (
      sqs.length === sqBeforeTaScroll - 1 &&
      !sqs.some((s) => s.box.y >= taWrap.top && s.box.y <= taWrap.bottom)
    );
  }, "scrolled-out textarea squiggle removed from page and #wrap-ta");
  await browser.executeScript(
    `document.querySelector("#wrap-ta").scrollTop = 0;`,
    [],
  );
  await waitForCondition(async () => {
    const sqs = await findVisibleNodes(browser, context, "lexicon-squiggle");
    return (
      sqs.length === sqBeforeTaScroll &&
      sqs.some((s) => s.box.y >= taWrap.top && s.box.y <= taWrap.bottom)
    );
  }, "textarea squiggle restored inside #wrap-ta");
  console.log("[firefox] #83 ancestor badge + squiggle clipping, sliver hide, collapse/recover, and nesting passed.");

  // 2. Same-origin and cross-origin iframes (host-disabled keeps checking cross-origin subframe).
  const typeInFrame = async (frameContext, text) => {
    await waitForCondition(async () => {
      const res = await browser.scriptCallFunction({
        functionDeclaration: `(val) => {
          const el = document.getElementById("frame-notes");
          if (!el) return false;
          el.focus();
          el.value = val;
          el.dispatchEvent(new Event("input", { bubbles: true }));
          return true;
        }`,
        arguments: [{ type: "string", value: text }],
        target: { context: frameContext },
        awaitPromise: false,
      });
      return res.type === "success" && res.result.value === true;
    }, "iframe #frame-notes to receive text");
  };

  await navigateTo(browser, context, `http://${FIXTURE_HOST}/iframe-host.html`);
  const sameContexts = await waitForCondition(async () => {
    const list = await listBrowsingContexts(browser, context);
    return list.find((c) => c.url.includes("iframe-inner.html")) || null;
  }, "same-origin iframe context");
  await typeInFrame(sameContexts.context, "Same origin errror");
  await waitForVisibleNode(browser, sameContexts.context, "lexicon-squiggle");
  console.log("[firefox] Same-origin iframe proofreading passed.");

  await navigateTo(browser, context, `http://${FIXTURE_HOST}/iframe-host.html?port=${CROSS_ORIGIN_PORT}`);
  const xOriginCtx = await waitForCondition(async () => {
    const list = await listBrowsingContexts(browser, context);
    return list.find((c) => c.url.startsWith(`http://localhost:${CROSS_ORIGIN_PORT}/`)) || null;
  }, "cross-origin iframe context");
  // Disable the host origin via toolbar popup and confirm cross-origin subframe stays active.
  await inChrome(browser, async () => {
    await openToolbarPopup(browser, (s) => !s.disableSiteDisabled);
    await evalPopup(
      browser,
      `(doc) => {
        const box = doc.getElementById("disable-site");
        if (!box.checked) {
          box.checked = true;
          box.dispatchEvent(new doc.defaultView.Event("change", { bubbles: true }));
        }
        return true;
      }`,
    );
    await waitForCondition(
      async () => (await evalPopup(browser, `(d) => d.getElementById("lex-status").dataset.lexStatus`)) === "disabled",
      "host site disabled in popup",
    );
    await closeToolbarPopup(browser);
  });
  const hostNotes = await browser.$("#host-notes");
  await hostNotes.click();
  await hostNotes.addValue("Host disabled errror line.");
  await new Promise((r) => setTimeout(r, 900));
  assert.equal((await findNodesByClass(browser, context, "lexicon-squiggle")).length, 0);
  await typeInFrame(xOriginCtx.context, "Cross origin errror");
  await waitForVisibleNode(browser, xOriginCtx.context, "lexicon-squiggle");
  assert.equal((await findNodesByClass(browser, context, "lexicon-squiggle")).length, 0);
  // Re-enable host origin so subsequent checks are clean.
  await inChrome(browser, async () => {
    await openToolbarPopup(browser, (s) => !s.disableSiteDisabled);
    await evalPopup(
      browser,
      `(doc) => {
        const box = doc.getElementById("disable-site");
        if (box.checked) {
          box.checked = false;
          box.dispatchEvent(new doc.defaultView.Event("change", { bubbles: true }));
        }
        return true;
      }`,
    );
    await closeToolbarPopup(browser);
  });
  console.log("[firefox] Cross-origin iframe proofreading with host disabled passed.");

  // 3. Closed-shadow badge panel contrast & overflow invariants on light & dark host pages.
  for (const theme of ["light", "dark"]) {
    const url = theme === "dark" ? `${FIXTURE_URL}?theme=dark` : FIXTURE_URL;
    await navigateTo(browser, context, url);
    const notes = await browser.$("#notes");
    await notes.click();
    await notes.addValue("Contrast check errror line.");
    const badge = await waitForVisibleNode(browser, context, "badge");
    await clickAt(browser, [badge.box.x, badge.box.y]);
    await waitForVisibleNode(browser, context, "panel");
    await auditClosedPanelContrast(browser, context, `shadow-panel-${theme}-host`, invariantIssues);
  }
  if (invariantIssues.length > 0) {
    assert.fail(
      `[firefox closed-shadow invariants] failures found:\n${JSON.stringify(invariantIssues, null, 2)}`,
    );
  }
  console.log("[firefox] Closed-shadow panel contrast/overflow invariants passed (light & dark hosts).");
}
