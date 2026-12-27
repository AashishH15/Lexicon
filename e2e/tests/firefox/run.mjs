import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import {
  FIREFOX_DIST_DIR,
  GECKO_ID,
  buildFirefoxExtension,
  findShortcutsTo,
  isCachedWindowsFirefox,
  launchFirefox,
  resolveFirefoxBinary,
  startDaemon,
  startProxy,
} from "./harness.mjs";
import { runSmokeSuite } from "./smoke.mjs";
import { runPopupAndPairingSuite } from "./popup-and-pairing.mjs";
import { runInputFieldsSuite } from "./input-fields.mjs";
import { runClippingAndIframesSuite } from "./clipping-and-iframes.mjs";

const SUITES = [
  ["smoke", runSmokeSuite],
  ["popup-and-pairing", runPopupAndPairingSuite],
  ["input-fields", runInputFieldsSuite],
  ["clipping-and-iframes", runClippingAndIframesSuite],
];

async function main() {
  buildFirefoxExtension();

  const extensionUuid = crypto.randomUUID();
  const extensionOrigin = `moz-extension://${extensionUuid}`;
  const binary = resolveFirefoxBinary();
  const shortcutsToKeep = isCachedWindowsFirefox(binary) ? [] : findShortcutsTo(binary);
  const cleanups = [];
  try {
    const daemon = await startDaemon();
    cleanups.push(["test daemon", daemon.stop]);
    const proxy = await startProxy(daemon.port);
    cleanups.push(["proxy", proxy.stop]);
    // Clean up Windows Start Menu shortcuts after Firefox exits.
    cleanups.push([
      "Start Menu cleanup",
      () => {
        for (const shortcut of findShortcutsTo(binary)) {
          if (!shortcutsToKeep.includes(shortcut)) fs.rmSync(shortcut);
        }
      },
    ]);
    const browser = await launchFirefox(proxy.port, extensionUuid, binary);
    cleanups.push(["Firefox", () => browser.deleteSession()]);

    const installed = await browser.webExtensionInstall({
      extensionData: { type: "path", path: FIREFOX_DIST_DIR },
    });
    assert.equal(installed.extension, GECKO_ID);

    const context = await browser.getWindowHandle();
    const env = { browser, daemon, proxy, extensionUuid, extensionOrigin, context };

    const onlyRaw = process.env.FIREFOX_SUITE?.trim();
    const onlySet = onlyRaw ? new Set(onlyRaw.split(",").map((s) => s.trim()).filter(Boolean)) : null;
    for (const [name, fn] of SUITES) {
      if (onlySet && !onlySet.has(name)) continue;
      proxy.reset();
      await fn(env);
    }
  } finally {
    for (const [name, stop] of cleanups.reverse()) {
      try {
        await stop();
      } catch (err) {
        console.error(`The ${name} did not stop cleanly: ${err.message}`);
        process.exitCode = 1;
      }
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
