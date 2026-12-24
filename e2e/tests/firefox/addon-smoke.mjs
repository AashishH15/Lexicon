import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import crypto from "node:crypto";
import { lookup } from "node:dns/promises";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { remote } from "webdriverio";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const E2E_DIR = path.resolve(HERE, "..", "..");
const REPO_ROOT = path.resolve(E2E_DIR, "..");
const FIREFOX_DIR = path.join(REPO_ROOT, "extension", "firefox");
const FIREFOX_DIST_DIR = path.join(FIREFOX_DIR, "dist");
const FIXTURE_PAGE = path.join(E2E_DIR, "fixtures", "field-page.html");
// This location is outside node_modules because `npm ci` deletes that folder.
const CACHED_FIREFOX = path.join(
  process.env.LOCALAPPDATA ?? os.homedir(),
  "lexicon-e2e-firefox",
  "firefox-162.0.2",
  "firefox.exe",
);

const FIREFOX_VERSION = "stable_162.0.2";
const GECKODRIVER_VERSION = "0.37.1";
const GECKO_ID = "lexicon@lexicon.app";
// Firefox replaces characters outside [a-z0-9_-] in the add-on ID with "_".
const ACTION_WIDGET_ID = `${GECKO_ID.replace(/[^a-z0-9_-]/g, "_")}-browser-action`;
// The WebDriver specification defines this key for element references.
const ELEMENT_KEY = "element-6066-11e4-a52e-4f735466cecf";

// The add-on tries this address first. The proxy maps it to the test daemon.
const ADDON_DAEMON_HOST = "127.0.0.1:18000";
// The proxy answers for this address. No server listens on it.
const FIXTURE_HOST = "127.0.0.1:18080";
const FIXTURE_URL = `http://${FIXTURE_HOST}/field-page.html`;
const SAMPLE_TEXT = "This sentence has an errror in it.";

async function waitForCondition(fn, description, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const result = await fn();
      if (result) return result;
    } catch (err) {
      lastError = err;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(
    `Timed out waiting for ${description}${lastError ? `: ${lastError.message}` : ""}`,
  );
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

function resolvePython() {
  if (process.env.LEXICON_E2E_PYTHON) return process.env.LEXICON_E2E_PYTHON;
  const isWindows = process.platform === "win32";
  const venvPython = path.join(
    REPO_ROOT,
    "backend",
    "venv",
    isWindows ? "Scripts" : "bin",
    isWindows ? "python.exe" : "python",
  );
  if (fs.existsSync(venvPython)) return venvPython;
  return isWindows ? "python" : "python3";
}

// This starts the packaged configuration: no development origins, and a desktop
// token from the environment, as the Tauri shell supplies it.
async function startDaemon() {
  const port = await getFreePort();
  const desktopToken = crypto.randomBytes(32).toString("hex");
  // The daemon writes its pairing file below the temp folder. A folder for each
  // run lets the cleanup delete that file.
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "lexicon-firefox-smoke-"));
  const env = {
    ...process.env,
    TEMP: tempDir,
    TMP: tempDir,
    TMPDIR: tempDir,
    LEXICON_HOST: "127.0.0.1",
    LEXICON_PORT: String(port),
    LEXICON_AUTH_TOKEN: desktopToken,
  };
  delete env.LEXICON_DEV_ORIGINS;
  delete env.LEXICON_EXTENSION_ORIGINS;

  const proc = spawn(resolvePython(), [path.join(E2E_DIR, "mocks", "backend-server.py")], {
    cwd: path.join(E2E_DIR, "mocks"),
    env,
    stdio: ["ignore", "ignore", "pipe"],
  });
  let stderr = "";
  let spawnError = null;
  proc.stderr.on("data", (chunk) => {
    stderr += chunk;
  });
  proc.on("error", (err) => {
    spawnError = err;
  });

  const stop = async () => {
    if (proc.pid && proc.exitCode === null && proc.signalCode === null) {
      const exited = new Promise((resolve) => proc.once("exit", resolve));
      // The venv python.exe starts a child process, so the full tree must stop.
      if (process.platform === "win32") {
        try {
          execFileSync("taskkill", ["/F", "/T", "/PID", String(proc.pid)], { stdio: "ignore" });
        } catch (err) {
          // Status 128 means that no such process exists. The daemon can exit
          // before Node receives the exit event.
          if (err.status !== 128) throw err;
        }
      } else {
        proc.kill("SIGTERM");
      }
      await exited;
    }
    fs.rmSync(tempDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  };

  const request = async (method, route) => {
    const res = await fetch(`http://127.0.0.1:${port}${route}`, {
      method,
      headers: { Authorization: `Bearer ${desktopToken}` },
    });
    assert.equal(res.status, 200, `${method} ${route} status`);
    return res.json();
  };

  const deadline = Date.now() + 30_000;
  for (;;) {
    const healthy = await fetch(`http://127.0.0.1:${port}/health`).then(
      (res) => res.ok,
      () => false,
    );
    if (healthy) break;
    if (spawnError || proc.exitCode !== null || Date.now() > deadline) {
      await stop();
      throw new Error(
        `The test daemon did not start. ${spawnError?.message ?? ""}\n${stderr.replaceAll(desktopToken, "[redacted]")}`,
      );
    }
    await new Promise((r) => setTimeout(r, 200));
  }

  return {
    port,
    createPairingCode: async () => (await request("POST", "/extension/pairing-code")).code,
    isPaired: async () => (await request("GET", "/extension/pairing")).paired,
    stop,
  };
}

// An installed Lexicon app can listen on 127.0.0.1:18000. All Firefox HTTP
// traffic goes through this proxy so the run cannot reach that app. Headers pass
// through unchanged, so the daemon applies its own Origin, bearer and CORS checks.
async function startProxy(daemonPort) {
  const daemonRequests = [];
  const server = http.createServer((req, res) => {
    const refuse = () => {
      if (!res.headersSent) res.writeHead(502);
      res.end();
    };
    const target = URL.canParse(req.url) ? new URL(req.url) : null;
    if (target?.host === FIXTURE_HOST) {
      if (target.pathname !== "/field-page.html") {
        res.writeHead(404);
        res.end();
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(fs.readFileSync(FIXTURE_PAGE));
      return;
    }
    if (target?.host !== ADDON_DAEMON_HOST) {
      refuse();
      return;
    }
    const upstream = http.request(
      {
        host: "127.0.0.1",
        port: daemonPort,
        method: req.method,
        path: target.pathname + target.search,
        headers: req.headers,
      },
      (upstreamRes) => {
        // The record keeps no token, only the fact that a bearer header exists.
        daemonRequests.push({
          method: req.method,
          path: target.pathname,
          origin: req.headers.origin ?? null,
          hasBearer: /^Bearer \S+$/.test(req.headers.authorization ?? ""),
          status: upstreamRes.statusCode,
        });
        res.writeHead(upstreamRes.statusCode, upstreamRes.rawHeaders);
        upstreamRes.pipe(res);
      },
    );
    upstream.on("error", refuse);
    req.pipe(upstream);
  });
  server.on("connect", (_req, socket) => socket.destroy());
  await new Promise((resolve, reject) => {
    server.on("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return {
    port: server.address().port,
    daemonRequests,
    stop: async () => {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

function resolveFirefoxBinary() {
  if (process.env.LEXICON_E2E_FIREFOX) return process.env.LEXICON_E2E_FIREFOX;
  if (fs.existsSync(CACHED_FIREFOX)) return CACHED_FIREFOX;
  // The Firefox self-extractor cannot parse a target path that contains a space.
  // It then installs Firefox on the whole system instead of extracting it.
  const cacheDir = process.env.WEBDRIVER_CACHE_DIR || os.tmpdir();
  if (process.platform === "win32" && /\s/.test(cacheDir)) {
    throw new Error(
      `The browser cache path contains a space: ${cacheDir}. Set WEBDRIVER_CACHE_DIR to a path without spaces, or set LEXICON_E2E_FIREFOX.`,
    );
  }
  console.log(`No cached Firefox at ${CACHED_FIREFOX}. WebdriverIO uses ${cacheDir}.`);
  return null;
}

function findShortcutsTo(binary) {
  if (process.platform !== "win32" || !binary) return [];
  const programs = path.join(
    process.env.APPDATA,
    "Microsoft",
    "Windows",
    "Start Menu",
    "Programs",
  );
  // The drive letter can differ in case, so the comparison omits it.
  const target = path.dirname(fs.realpathSync.native(binary)).slice(2) + path.sep;
  return fs
    .readdirSync(programs)
    .filter((name) => /^Firefox.*\.lnk$/i.test(name))
    .map((name) => path.join(programs, name))
    .filter((shortcut) => {
      const bytes = fs.readFileSync(shortcut);
      // A shortcut file can store its target path in ANSI or in UTF-16.
      return bytes.includes(target, 0, "latin1") || bytes.includes(target, 0, "utf16le");
    });
}
async function launchFirefox(proxyPort, extensionUuid, binary) {
  // WebdriverIO connects to "localhost" but starts geckodriver on 0.0.0.0. That
  // exposes a system-access driver to the network, and it fails when localhost
  // resolves to ::1 only. Binding to the resolved loopback address fixes both.
  const { address: driverHost } = await lookup("localhost");
  return remote({
    // WebdriverIO error logs contain command arguments, which include typed text.
    logLevel: "silent",
    capabilities: {
      browserName: "firefox",
      browserVersion: FIREFOX_VERSION,
      webSocketUrl: true,
      "wdio:geckodriverOptions": {
        geckoDriverVersion: GECKODRIVER_VERSION,
        host: driverHost,
        allowSystemAccess: true,
      },
      "moz:firefoxOptions": {
        ...(binary ? { binary } : {}),
        args: process.env.HEADED === "1" ? [] : ["-headless"],
        prefs: {
          "extensions.webextensions.uuids": JSON.stringify({ [GECKO_ID]: extensionUuid }),
          "network.proxy.type": 1,
          "network.proxy.http": "127.0.0.1",
          "network.proxy.http_port": proxyPort,
          "network.proxy.ssl": "127.0.0.1",
          "network.proxy.ssl_port": proxyPort,
          "network.proxy.no_proxies_on": "",
          "network.proxy.allow_hijacking_localhost": true,
          "ui.popup.disable_autohide": true,
          // On Windows, this stops the "Firefox Private Browsing" Start Menu
          // shortcut that Firefox adds for each new profile.
          "browser.privateWindowSeparation.enabled": false,
        },
      },
    },
  });
}

async function inChrome(browser, fn) {
  await browser.setMozContext("chrome");
  try {
    return await fn();
  } finally {
    await browser.setMozContext("content");
  }
}

// BiDi does not list the popup in its default context tree. A frame script gives
// the browser window access to the popup document.
async function readPopup(browser) {
  const state = await browser.executeAsyncScript(
    `const done = arguments[0];
     const popup = document.querySelector(".webextension-popup-browser");
     if (!popup) { done(null); return; }
     const name = "lexicon-smoke:" + Math.random();
     popup.messageManager.addMessageListener(name, function onState({ data }) {
       popup.messageManager.removeMessageListener(name, onState);
       done(data);
     });
     const frameScript = (name) => {
       const doc = content.document;
       const code = doc.getElementById("pairing-code");
       const button = doc.getElementById("pairing-button");
       if (!code || !button) { sendAsyncMessage(name, null); return; }
       const center = (el) => {
         const r = el.getBoundingClientRect();
         return r.width && r.height ? [r.x + r.width / 2, r.y + r.height / 2] : null;
       };
       sendAsyncMessage(name, {
         url: doc.URL,
         connection: doc.getElementById("lex-status").dataset.lexStatus,
         message: doc.getElementById("pairing-status").textContent,
         code: code.value,
         codeFocused: doc.activeElement === code,
         busy: button.disabled,
         codeCenter: center(code),
         buttonCenter: center(button),
       });
     };
     const source = "(" + frameScript + ")(" + JSON.stringify(name) + ")";
     popup.messageManager.loadFrameScript("data:," + encodeURIComponent(source), false);`,
    [],
  );
  if (!state) return null;
  const [left, top] = await browser.executeScript(
    `const r = document.querySelector(".webextension-popup-browser").getBoundingClientRect();
     return [r.x, r.y];`,
    [],
  );
  const toWindow = (point) => point && [Math.round(left + point[0]), Math.round(top + point[1])];
  return {
    ...state,
    codeCenter: toWindow(state.codeCenter),
    buttonCenter: toWindow(state.buttonCenter),
  };
}

// background.js rejects pairing messages that come from a tab. The real toolbar
// popup has no tab, so this opens it instead of loading popup.html by URL.
async function openToolbarPopup(browser) {
  await browser.executeScript(
    `const { CustomizableUI } = ChromeUtils.importESModule(
       "moz-src:///browser/components/customizableui/CustomizableUI.sys.mjs");
     CustomizableUI.addWidgetToArea(arguments[0], CustomizableUI.AREA_NAVBAR);`,
    [ACTION_WIDGET_ID],
  );
  const button = await browser.findElement("css selector", `#${ACTION_WIDGET_ID} toolbarbutton`);
  await browser.elementClick(button[ELEMENT_KEY]);
  // The panel moves and resizes while it opens. A click during that time misses.
  let previous = null;
  return waitForCondition(async () => {
    const isOpen = await browser.executeScript(
      `return document.querySelector(".webextension-popup-browser")?.closest("panel")?.state === "open";`,
      [],
    );
    const state = await readPopup(browser);
    if (!isOpen || !state?.codeCenter || !state.buttonCenter) return null;
    const layout = JSON.stringify([state.codeCenter, state.buttonCenter]);
    const settled = layout === previous;
    previous = layout;
    return settled ? state : null;
  }, "the toolbar popup to show a settled pairing form");
}

async function closeToolbarPopup(browser) {
  await browser.executeScript(
    `document.querySelector(".webextension-popup-browser").closest("panel").hidePopup();`,
    [],
  );
  await waitForCondition(
    () =>
      browser.executeScript(
        `return !document.querySelector(".webextension-popup-browser");`,
        [],
      ),
    "the toolbar popup to close",
  );
}

async function clickAt(browser, [x, y]) {
  await browser.performActions([
    {
      type: "pointer",
      id: "mouse",
      parameters: { pointerType: "mouse" },
      actions: [
        { type: "pointerMove", duration: 0, origin: "viewport", x, y },
        { type: "pointerDown", button: 0 },
        { type: "pointerUp", button: 0 },
      ],
    },
  ]);
}

async function submitPairingCode(browser, popup, code) {
  await clickAt(browser, popup.codeCenter);
  await waitForCondition(
    async () => (await readPopup(browser))?.codeFocused,
    "the pairing code field to take focus",
  );
  const keys = [...code].flatMap((value) => [
    { type: "keyDown", value },
    { type: "keyUp", value },
  ]);
  await browser.performActions([{ type: "key", id: "keyboard", actions: keys }]).catch(() => {
    // The original error message contains the keys, which spell the pairing code.
    throw new Error("Firefox rejected the key input for the pairing code.");
  });
  const typed = await waitForCondition(async () => {
    const state = await readPopup(browser);
    return state?.code === code ? state : null;
  }, "the popup to receive the typed code");
  await clickAt(browser, typed.buttonCenter);
}

async function pairThroughPopup(browser, extensionUuid, code) {
  await inChrome(browser, async () => {
    const popup = await openToolbarPopup(browser);
    assert.equal(popup.url, `moz-extension://${extensionUuid}/popup.html`);

    await submitPairingCode(browser, popup, code);
    const result = await waitForCondition(async () => {
      const state = await readPopup(browser);
      return state?.message && !state.busy ? state : null;
    }, "a pairing result in the popup");
    assert.match(result.message, /^Paired\b/);

    await waitForCondition(async () => {
      const state = await readPopup(browser);
      return state && !["checking", "no-connection"].includes(state.connection);
    }, "the popup to show a connected status");
    await closeToolbarPopup(browser);
  });
}

// BiDi serialization reads closed shadow roots without opening them.
async function findNodesByClass(browser, context, className) {
  const { nodes } = await browser.browsingContextLocateNodes({
    context,
    locator: { type: "css", value: "html" },
    serializationOptions: { maxDomDepth: null, includeShadowTree: "all" },
  });
  const found = [];
  const visit = (node, shadowMode) => {
    const classes = node.value?.attributes?.class?.split(/\s+/) ?? [];
    if (classes.includes(className)) {
      found.push({ sharedId: node.sharedId, attributes: node.value.attributes, shadowMode });
    }
    for (const child of node.value?.children ?? []) visit(child, shadowMode);
    const root = node.value?.shadowRoot;
    if (root) visit(root, root.value.mode);
  };
  for (const node of nodes) visit(node, null);
  return found;
}

async function boxOf(browser, context, { sharedId }) {
  const response = await browser.scriptCallFunction({
    functionDeclaration:
      "(el) => { const r = el.getBoundingClientRect(); return JSON.stringify([r.width, r.height]); }",
    arguments: [{ sharedId }],
    target: { context },
    awaitPromise: false,
  });
  assert.equal(response.type, "success");
  const [width, height] = JSON.parse(response.result.value);
  return { width, height };
}

async function waitForVisibleNode(browser, context, className, accept) {
  return waitForCondition(async () => {
    for (const node of await findNodesByClass(browser, context, className)) {
      if (!accept(node)) continue;
      const box = await boxOf(browser, context, node);
      if (box.width > 0 && box.height > 0) return { ...node, box };
    }
    return null;
  }, `a visible .${className}`);
}

async function main() {
  execFileSync(process.execPath, [path.join(FIREFOX_DIR, "build.mjs")], {
    cwd: REPO_ROOT,
    stdio: "ignore",
  });

  const extensionUuid = crypto.randomUUID();
  const extensionOrigin = `moz-extension://${extensionUuid}`;
  const binary = resolveFirefoxBinary();
  // LEXICON_E2E_FIREFOX can name a Firefox that a person uses, so its existing
  // shortcuts must stay. Only this script uses the cached copy, so any shortcut to
  // that copy comes from a test run.
  const shortcutsToKeep = binary === CACHED_FIREFOX ? [] : findShortcutsTo(binary);
  const cleanups = [];
  try {
    const daemon = await startDaemon();
    cleanups.push(["test daemon", daemon.stop]);
    const proxy = await startProxy(daemon.port);
    cleanups.push(["proxy", proxy.stop]);
    // On Windows, Firefox can add a "Firefox" Start Menu shortcut at startup. No
    // tested preference stops it. Cleanups run in reverse order, so this one runs
    // after Firefox closes.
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

    const context = await browser.getWindowHandle();
    await browser.browsingContextNavigate({ context, url: FIXTURE_URL, wait: "complete" });
    const notes = await browser.$("#notes");
    await notes.click();
    await notes.addValue(SAMPLE_TEXT);
    assert.equal(await notes.getValue(), SAMPLE_TEXT);

    const squiggle = await waitForVisibleNode(browser, context, "lexicon-squiggle", () => true);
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
