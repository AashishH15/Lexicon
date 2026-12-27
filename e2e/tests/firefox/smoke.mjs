import assert from "node:assert/strict";
import {
  FIXTURE_URL,
  navigateTo,
  pairThroughPopup,
  waitForVisibleNode,
} from "./harness.mjs";

const SAMPLE_TEXT = "This sentence has an errror in it.";

export async function runSmokeSuite(env) {
  const { browser, daemon, proxy, extensionUuid, extensionOrigin, context } = env;

  assert.equal(await daemon.isPaired(), false);
  await pairThroughPopup(browser, extensionUuid, await daemon.createPairingCode());
  assert.equal(await daemon.isPaired(), true);
  assert.ok(
    proxy.daemonRequests.some(
      (r) => r.path === "/auth/pair" && r.origin === extensionOrigin && r.status === 200,
    ),
    "The daemon must accept /auth/pair from the origin of this run",
  );
  console.log("[firefox] Pairing passed through the toolbar popup.");

  await navigateTo(browser, context, FIXTURE_URL);
  const notes = await browser.$("#notes");
  await notes.click();
  await notes.addValue(SAMPLE_TEXT);
  assert.equal(await notes.getValue(), SAMPLE_TEXT);

  const squiggle = await waitForVisibleNode(browser, context, "lexicon-squiggle");
  const badge = await waitForVisibleNode(
    browser,
    context,
    "badge",
    (node) => node.attributes["data-lex-status"] === "issues",
  );
  assert.equal(badge.shadowMode, "closed");
  assert.ok(
    proxy.daemonRequests.some(
      (r) => r.method === "POST" && r.path === "/grammar/check" && r.hasBearer && r.status === 200,
    ),
    "The daemon must accept /grammar/check with a bearer token",
  );
  const size = ({ box }) => `${box.width}x${box.height}`;
  console.log(`[firefox] Squiggle ${size(squiggle)} and closed-shadow badge ${size(badge)} passed.`);
}
