import assert from "node:assert/strict";
import { AUDIT_LAYOUT_AND_CONTRAST_FN } from "../../fixtures/visual-invariants.mjs";
import {
  FIXTURE_URL,
  closeToolbarPopup,
  evalPopup,
  inChrome,
  navigateTo,
  openToolbarPopup,
  pairThroughPopup,
  readPopup,
  waitForCondition,
  waitForVisibleNode,
  findNodesByClass,
} from "./harness.mjs";

async function setCheckboxInPopup(browser, id, checked) {
  await evalPopup(
    browser,
    `(doc, _win, arg) => {
      const box = doc.getElementById(arg.id);
      if (!box) throw new Error("Missing checkbox #" + arg.id);
      if (box.checked !== arg.checked) {
        box.checked = arg.checked;
        box.dispatchEvent(new doc.defaultView.Event("change", { bubbles: true }));
      }
      return box.checked;
    }`,
    { id, checked },
  );
}

async function clickPopupId(browser, id) {
  await evalPopup(
    browser,
    `(doc, _win, targetId) => {
      const btn = doc.getElementById(targetId);
      if (!btn) throw new Error("Missing element #" + targetId);
      btn.click();
      return true;
    }`,
    id,
  );
}

async function assertPopupInvariants(browser, label, report) {
  const result = await evalPopup(
    browser,
    `(doc, win, opts) => {
      const audit = ${AUDIT_LAYOUT_AND_CONTRAST_FN};
      return audit(doc, win, opts);
    }`,
    { clipSelector: "body", checkHorizontalClip: true },
  );
  if (
    result.overflowFailures.length ||
    result.contrastFailures.length ||
    result.uiContrastFailures.length
  ) {
    report.push({ label, ...result });
  }
}

export async function runPopupAndPairingSuite(env) {
  const { browser, daemon, proxy, extensionUuid, context } = env;
  const invariantIssues = [];

  // 1. Unpaired popup shows "Pairing required" with no 401/403 polling spam;
  //    invalid pairing code fails cleanly without marking paired.
  await daemon.revokePairing();
  proxy.reset();
  await inChrome(browser, async () => {
    const popup = await openToolbarPopup(
      browser,
      (s) => Boolean(s.codeCenter && s.buttonCenter) && s.connection === "pairing-required",
    );
    assert.equal(popup.statusText, "Pairing required");
    assert.equal(popup.engineText, "");
    await assertPopupInvariants(browser, "unpaired-form", invariantIssues);
    // addon-smoke leaves a token that is now revoked server-side; the initial
    // open clears it on 401. Never send /auth/handshake, and stop polling once unpaired.
    const handshakeCalls = proxy.daemonRequests.filter((r) => r.path === "/auth/handshake");
    assert.equal(handshakeCalls.length, 0, "Firefox must never call /auth/handshake");
    proxy.reset();
    await new Promise((r) => setTimeout(r, 500));
    const authNoise = proxy.daemonRequests.filter(
      (r) =>
        r.path === "/auth/handshake" ||
        ((r.path === "/dictionary" || r.path.startsWith("/ai/status")) &&
          (r.status === 401 || r.status === 403)),
    );
    assert.equal(
      authNoise.length,
      0,
      `Unpaired Firefox must not poll handshake/protected endpoints: ${JSON.stringify(authNoise)}`,
    );
    await evalPopup(
      browser,
      `(doc) => {
        const input = doc.getElementById("pairing-code");
        input.value = "ZZZZ-ZZZZ";
        input.dispatchEvent(new doc.defaultView.Event("input", { bubbles: true }));
        doc.getElementById("pairing-button").click();
        return true;
      }`,
    );
    const failed = await waitForCondition(async () => {
      const state = await readPopup(browser);
      return state?.pairingError && !state.busy ? state : null;
    }, "an invalid pairing code error");
    assert.ok(failed.message.length > 0);
    await closeToolbarPopup(browser);
  });
  assert.equal(await daemon.isPaired(), false);

  // 2. Pair validly, verify persistence across page reload/navigation.
  await pairThroughPopup(browser, extensionUuid, await daemon.createPairingCode());
  assert.equal(await daemon.isPaired(), true);
  await navigateTo(browser, context, FIXTURE_URL);
  await navigateTo(browser, context, FIXTURE_URL);
  await inChrome(browser, async () => {
    const popup = await openToolbarPopup(
      browser,
      (s) => s.connection === "idle",
    );
    assert.equal(popup.connection, "idle");
    assert.equal(popup.statusText, "Lex is ready.");
    assert.match(popup.engineText, /Standard/);
    assert.match(popup.message, /^Paired\b/);
    assert.match(popup.proofreadLanguage, /en-US/);
    await assertPopupInvariants(browser, "paired-idle", invariantIssues);
    await closeToolbarPopup(browser);
  });
  console.log("[firefox] Invalid code, pairing persistence, and unpaired/idle popup invariants passed.");

  // 3. Revocation -> 401 clears stored token and prompts re-pair, then re-pair cleanly.
  await daemon.revokePairing();
  assert.equal(await daemon.isPaired(), false);
  await navigateTo(browser, context, FIXTURE_URL);
  const notes = await browser.$("#notes");
  await notes.click();
  await notes.addValue("Trigger auth check errror.");
  await waitForCondition(
    () => proxy.daemonRequests.some((r) => r.status === 401),
    "daemon to reject revoked token with 401",
  );
  await inChrome(browser, async () => {
    const popup = await openToolbarPopup(browser, (s) => !s.pairingHidden);
    await waitForCondition(async () => {
      const s = await readPopup(browser);
      return (
        s &&
        (s.connection === "pairing-required" ||
          s.connection === "no-connection" ||
          /Pairing ended|Connect|not paired/i.test(s?.message || ""))
      );
    }, "popup to reflect revoked pairing");
    await closeToolbarPopup(browser);
  });
  await pairThroughPopup(browser, extensionUuid, await daemon.createPairingCode());
  assert.equal(await daemon.isPaired(), true);
  console.log("[firefox] Pairing revocation -> 401 -> re-pair passed.");

  // 4. Popup transitions (idle, paused, offline, site-disable), dict add/remove sync, all-clear badge.
  proxy.reset();
  proxy.setGrammarMatches([
    {
      token: "errror",
      message: "Possible spelling mistake found.",
      replacements: ["error"],
      category: "TYPOS",
    },
  ]);
  await navigateTo(browser, context, FIXTURE_URL);
  await inChrome(browser, async () => {
    const popup = await openToolbarPopup(
      browser,
      (s) => s.connection === "idle" && !s.pauseDisabled,
    );
    await setCheckboxInPopup(browser, "pause-proofreading", true);
    await waitForCondition(async () => {
      const s = await readPopup(browser);
      return s?.connection === "disabled" && /paused/i.test(s.settingsStatus);
    }, "paused status in popup");
    await setCheckboxInPopup(browser, "pause-proofreading", false);
    await waitForCondition(async () => {
      const s = await readPopup(browser);
      return s?.connection === "idle";
    }, "idle status after unpausing");

    // Dictionary add and remove sync through real daemon.
    await evalPopup(
      browser,
      `(doc) => {
        const input = doc.getElementById("dictionary-word");
        input.value = "customffword";
        input.dispatchEvent(new doc.defaultView.Event("input", { bubbles: true }));
        doc.getElementById("dictionary-add-button").click();
        return true;
      }`,
    );
    await waitForCondition(async () => {
      const s = await readPopup(browser);
      return s?.dictWords.includes("customffword");
    }, "dictionary word to appear in popup");
    const afterAdd = await daemon.getDictionary();
    assert.ok(afterAdd.words.includes("customffword"), "Daemon must persist added dictionary word");

    await evalPopup(
      browser,
      `(doc) => {
        const btn = Array.from(doc.querySelectorAll("#dictionary-list li"))
          .find((li) => li.textContent.includes("customffword"))
          ?.querySelector(".dictionary-remove");
        if (!btn) throw new Error("Missing remove button for customffword");
        btn.click();
        return true;
      }`,
    );
    await waitForCondition(async () => {
      const s = await readPopup(browser);
      return s && !s.dictWords.includes("customffword");
    }, "dictionary word to disappear from popup");
    const afterRemove = await daemon.getDictionary();
    assert.ok(!afterRemove.words.includes("customffword"), "Daemon must remove dictionary word");

    // Site-disable toggle suppresses squiggles.
    await setCheckboxInPopup(browser, "disable-site", true);
    await waitForCondition(async () => {
      const s = await readPopup(browser);
      return s?.connection === "disabled" && /disabled on this site/i.test(s.settingsStatus);
    }, "site-disabled status in popup");
    await closeToolbarPopup(browser);
  });

  await navigateTo(browser, context, FIXTURE_URL);
  await (await browser.$("#notes")).click();
  await (await browser.$("#notes")).addValue("Another errror while disabled.");
  await new Promise((r) => setTimeout(r, 900));
  assert.equal((await findNodesByClass(browser, context, "lexicon-squiggle")).length, 0);

  await inChrome(browser, async () => {
    await openToolbarPopup(browser, (s) => !s.disableSiteDisabled);
    await setCheckboxInPopup(browser, "disable-site", false);
    await waitForCondition(async () => {
      const s = await readPopup(browser);
      return s?.connection === "idle";
    }, "site re-enabled status");
    await closeToolbarPopup(browser);
  });

  await navigateTo(browser, context, FIXTURE_URL);
  await (await browser.$("#notes")).click();
  await (await browser.$("#notes")).addValue("This text is completely clean.");
  const clearBadge = await waitForVisibleNode(
    browser,
    context,
    "badge",
    (node) => node.attributes["data-lex-status"] === "all-clear",
  );
  assert.equal(clearBadge.shadowMode, "closed");

  // Offline probe -> no-connection.
  proxy.setOffline(true);
  await inChrome(browser, async () => {
    await openToolbarPopup(browser, (s) => s.connection === "no-connection");
    await closeToolbarPopup(browser);
  });
  proxy.setOffline(false);
  console.log("[firefox] Popup states, dictionary add/remove sync, site toggle, and all-clear badge passed.");

  // 5. #77 unconfigured AI setup notice inside real toolbar popup.
  proxy.setAiStatusOverride({
    models_ready: { "2b": false, "0.8b": false, quality: false },
    active_backend: "none",
    active_model_key: null,
    ollama_available: false,
    lmstudio_available: false,
  });
  await navigateTo(browser, context, FIXTURE_URL);
  await inChrome(browser, async () => {
    await openToolbarPopup(browser, (s) => s.connection === "idle" && !s.aiNoticeHidden);
    await assertPopupInvariants(browser, "ai-setup-notice", invariantIssues);

    // Notice hides when paused and returns when unpaused.
    await setCheckboxInPopup(browser, "pause-proofreading", true);
    await waitForCondition(async () => (await readPopup(browser))?.aiNoticeHidden, "AI notice hidden when paused");
    await setCheckboxInPopup(browser, "pause-proofreading", false);
    await waitForCondition(async () => !(await readPopup(browser))?.aiNoticeHidden, "AI notice visible after unpause");

    // Notice hides when site is disabled and returns when re-enabled.
    await setCheckboxInPopup(browser, "disable-site", true);
    await waitForCondition(async () => (await readPopup(browser))?.aiNoticeHidden, "AI notice hidden when site disabled");
    await setCheckboxInPopup(browser, "disable-site", false);
    await waitForCondition(async () => !(await readPopup(browser))?.aiNoticeHidden, "AI notice visible after re-enable");

    const openAndAssert = async (override, expectedSubstr) => {
      proxy.setOpenAiSettingsOverride(override);
      await clickPopupId(browser, "ai-setup-open");
      const s = await waitForCondition(async () => {
        const cur = await readPopup(browser);
        return cur?.aiFeedbackText?.includes(expectedSubstr) ? cur : null;
      }, `AI setup feedback containing "${expectedSubstr}"`);
      assert.equal(s.aiFeedbackError, false);
      assert.equal(s.aiOpenDisabled, false);
      assert.equal(s.aiRecheckDisabled, false);
    };

    await openAndAssert(
      { status: 200, body: { ok: true, queued: false, desktop_available: false } },
      "Open Lexicon, go to Settings → Lex's Engine to set up a model, then click Check again.",
    );
    await openAndAssert(
      { status: 200, body: { ok: true, queued: true, desktop_available: true } },
      "Opening Settings → Lex's Engine in Lexicon.",
    );
    await openAndAssert(
      { status: 404, body: { detail: "Not Found" } },
      "Open Lexicon, go to Settings → Lex's Engine to set up a model, then click Check again.",
    );
    await openAndAssert(
      { status: 429, body: { ok: false, error: "rate_limited" } },
      "Already opening Lexicon. Check the app window or taskbar.",
    );

    // Check again while unconfigured stays visible.
    await clickPopupId(browser, "ai-setup-recheck");
    const stillMissing = await waitForCondition(async () => {
      const cur = await readPopup(browser);
      return cur?.aiFeedbackText?.includes("Still not configured.") ? cur : null;
    }, "still-unconfigured feedback");
    assert.equal(stillMissing.aiNoticeHidden, false);

    // Once backend reports Standard ready, Check again hides the notice.
    proxy.setAiStatusOverride(null);
    await clickPopupId(browser, "ai-setup-recheck");
    const resolved = await waitForCondition(async () => {
      const cur = await readPopup(browser);
      return cur?.aiNoticeHidden && cur.engineText.includes("Standard") ? cur : null;
    }, "AI notice to clear after model becomes ready");
    assert.equal(resolved.aiNoticeHidden, true);
    await closeToolbarPopup(browser);
  });

  // Notice also hides when offline.
  proxy.setAiStatusOverride({
    models_ready: { "2b": false, "0.8b": false, quality: false },
    active_backend: "none",
    active_model_key: null,
  });
  proxy.setOffline(true);
  await inChrome(browser, async () => {
    const off = await openToolbarPopup(browser, (s) => s.connection === "no-connection");
    assert.equal(off.aiNoticeHidden, true);
    await closeToolbarPopup(browser);
  });
  proxy.setOffline(false);
  console.log("[firefox] #77 AI setup notice checks passed.");
  if (invariantIssues.length > 0) {
    assert.fail(
      `[firefox popup invariants] found ${invariantIssues.length} state(s) with WCAG AA / overflow failures:\n${JSON.stringify(invariantIssues, null, 2)}`,
    );
  }
  console.log("[firefox] Popup contrast/overflow invariants passed.");
}
