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
export const E2E_DIR = path.resolve(HERE, "..", "..");
export const REPO_ROOT = path.resolve(E2E_DIR, "..");
export const FIREFOX_DIR = path.join(REPO_ROOT, "extension", "firefox");
export const FIREFOX_DIST_DIR = path.join(FIREFOX_DIR, "dist");
export const FIXTURES_DIR = path.join(E2E_DIR, "fixtures");

// Outside node_modules so `npm ci` does not delete the Windows cache.
const CACHED_WINDOWS_FIREFOX = path.join(
  process.env.LOCALAPPDATA ?? os.homedir(),
  "lexicon-e2e-firefox",
  "firefox-162.0.2",
  "firefox.exe",
);

export const FIREFOX_VERSION = "stable_162.0.2";
export const GECKODRIVER_VERSION = "0.37.1";
export const GECKO_ID = "lexicon@lexicon.app";
// Firefox replaces characters outside [a-z0-9_-] in the add-on ID with "_".
export const ACTION_WIDGET_ID = `${GECKO_ID.replace(/[^a-z0-9_-]/g, "_")}-browser-action`;
// WebDriver specification key for element references.
const ELEMENT_KEY = "element-6066-11e4-a52e-4f735466cecf";

// The add-on probes this address first; the proxy maps it to the test daemon.
export const ADDON_DAEMON_HOST = "127.0.0.1:18000";
// Virtual fixture hosts answered directly by the proxy (no listeners needed).
export const FIXTURE_HOST = "127.0.0.1:18080";
export const CROSS_ORIGIN_PORT = 18081;
export const CROSS_ORIGIN_HOST = `localhost:${CROSS_ORIGIN_PORT}`;
export const FIXTURE_URL = `http://${FIXTURE_HOST}/field-page.html`;

const STATIC_FIXTURES = new Map([
  ["/field-page.html", path.join(FIXTURES_DIR, "field-page.html")],
  ["/iframe-host.html", path.join(FIXTURES_DIR, "iframe-host.html")],
  ["/iframe-inner.html", path.join(FIXTURES_DIR, "iframe-inner.html")],
]);

export async function waitForCondition(fn, description, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const result = await fn();
      if (result) return result;
    } catch (err) {
      lastError = err;
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(
    `Timed out waiting for ${description}${lastError ? `: ${lastError.message}` : ""}`,
  );
}

export function getFreePort() {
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

export function buildFirefoxExtension() {
  execFileSync(process.execPath, [path.join(FIREFOX_DIR, "build.mjs")], {
    cwd: REPO_ROOT,
    stdio: "ignore",
  });
}

// Packaged configuration: no dev origins, desktop token supplied by env.
export async function startDaemon() {
  const port = await getFreePort();
  const desktopToken = crypto.randomBytes(32).toString("hex");
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "lexicon-firefox-e2e-"));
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
      if (process.platform === "win32") {
        try {
          execFileSync("taskkill", ["/F", "/T", "/PID", String(proc.pid)], { stdio: "ignore" });
        } catch (err) {
          // Status 128 means the process exited before taskkill ran.
          if (err.status !== 128) throw err;
        }
      } else {
        proc.kill("SIGTERM");
      }
      await exited;
    }
    fs.rmSync(tempDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  };

  const request = async (method, route, body) => {
    const res = await fetch(`http://127.0.0.1:${port}${route}`, {
      method,
      headers: {
        Authorization: `Bearer ${desktopToken}`,
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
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
    revokePairing: async () => request("DELETE", "/extension/pairing"),
    getDictionary: async () => request("GET", "/dictionary"),
    addDictionaryWord: async (word) => request("POST", "/dictionary/add", { word }),
    removeDictionaryWord: async (word) => request("POST", "/dictionary/remove", { word }),
    stop,
  };
}

function readRequestBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function buildDynamicMatches(text, rules) {
  const out = [];
  for (const rule of rules) {
    if (typeof rule.token === "string") {
      let start = 0;
      while (start < text.length) {
        const idx = text.indexOf(rule.token, start);
        if (idx < 0) break;
        out.push({
          offset: idx,
          length: rule.token.length,
          message: rule.message || "Possible spelling mistake found.",
          replacements: rule.replacements || [],
          category: rule.category || "TYPOS",
        });
        start = idx + rule.token.length;
      }
    } else {
      out.push(rule);
    }
  }
  return out;
}

function corsHeadersFrom(upstreamRes, req) {
  const out = {};
  for (const [k, v] of Object.entries(upstreamRes.headers)) {
    if (k.toLowerCase().startsWith("access-control-") || k.toLowerCase() === "vary") {
      out[k] = v;
    }
  }
  if (!out["access-control-allow-origin"] && req.headers.origin) {
    out["access-control-allow-origin"] = req.headers.origin;
  }
  out["content-type"] = "application/json";
  return out;
}

// Intercepts all Firefox HTTP traffic so tests never hit a real desktop app on :18000.
// Daemon auth/CORS/pairing still run inside the real FastAPI process on daemonPort.
export async function startProxy(daemonPort) {
  const daemonRequests = [];
  const customRoutes = new Map();
  let offline = false;
  let aiStatusOverride = null;
  let openAiSettingsOverride = null;
  let grammarMatchesOverride = null;
  let grammarGate = null;

  const routeKey = (host, pathname) => `${host}${pathname}`;

  const server = http.createServer(async (req, res) => {
    const refuse = (code = 502) => {
      if (!res.headersSent) res.writeHead(code);
      res.end();
    };
    const target = URL.canParse(req.url) ? new URL(req.url) : null;
    if (!target) {
      refuse(400);
      return;
    }

    const key = routeKey(target.host, target.pathname);
    if (customRoutes.has(key)) {
      const html = customRoutes.get(key);
      const body = typeof html === "function" ? html(target) : html;
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(body);
      return;
    }

    if (
      (target.host === FIXTURE_HOST || target.host === CROSS_ORIGIN_HOST) &&
      STATIC_FIXTURES.has(target.pathname)
    ) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(fs.readFileSync(STATIC_FIXTURES.get(target.pathname)));
      return;
    }

    if (target.host === FIXTURE_HOST || target.host === CROSS_ORIGIN_HOST) {
      refuse(404);
      return;
    }

    if (target.host !== ADDON_DAEMON_HOST) {
      refuse(502);
      return;
    }

    if (offline) {
      req.resume();
      req.socket.destroy();
      return;
    }

    const reqBodyBuf = await readRequestBody(req);
    let parsedBody = null;
    if (reqBodyBuf.length > 0) {
      try {
        parsedBody = JSON.parse(reqBodyBuf.toString("utf8"));
      } catch {
        parsedBody = null;
      }
    }

    const forwardHeaders = { ...req.headers };
    delete forwardHeaders["content-length"];
    if (reqBodyBuf.length > 0) {
      forwardHeaders["content-length"] = String(reqBodyBuf.length);
    }

    if (
      req.method === "POST" &&
      target.pathname === "/grammar/check" &&
      grammarGate
    ) {
      const gate = grammarGate;
      gate.onStart?.(parsedBody);
      await gate.promise;
    }

    const upstream = http.request(
      {
        host: "127.0.0.1",
        port: daemonPort,
        method: req.method,
        path: target.pathname + target.search,
        headers: forwardHeaders,
      },
      (upstreamRes) => {
        const upstreamChunks = [];
        upstreamRes.on("data", (c) => upstreamChunks.push(c));
        upstreamRes.on("end", () => {
          const rawOut = Buffer.concat(upstreamChunks);
          // Omit bearer tokens; record only presence and request metadata.
          daemonRequests.push({
            method: req.method,
            path: target.pathname,
            origin: req.headers.origin ?? null,
            hasBearer: /^Bearer \S+$/.test(req.headers.authorization ?? ""),
            status: upstreamRes.statusCode,
            body: parsedBody,
          });

          const isOk = upstreamRes.statusCode === 200;
          if (
            isOk &&
            req.method === "GET" &&
            (target.pathname === "/ai/status" || target.pathname === "/ai/status/lite") &&
            aiStatusOverride
          ) {
            let base = {};
            try {
              base = JSON.parse(rawOut.toString("utf8"));
            } catch {
              base = {};
            }
            const merged = Buffer.from(
              JSON.stringify({ ...base, ...aiStatusOverride }),
              "utf8",
            );
            res.writeHead(200, {
              ...corsHeadersFrom(upstreamRes, req),
              "content-length": String(merged.length),
            });
            res.end(merged);
            return;
          }

          if (
            isOk &&
            req.method === "POST" &&
            target.pathname === "/extension/open-ai-settings" &&
            openAiSettingsOverride
          ) {
            const payload = Buffer.from(
              JSON.stringify(openAiSettingsOverride.body),
              "utf8",
            );
            res.writeHead(openAiSettingsOverride.status ?? 200, {
              ...corsHeadersFrom(upstreamRes, req),
              "content-length": String(payload.length),
            });
            res.end(payload);
            return;
          }

          if (
            isOk &&
            req.method === "POST" &&
            target.pathname === "/grammar/check" &&
            grammarMatchesOverride
          ) {
            const payload = Buffer.from(
              JSON.stringify({
                matches: buildDynamicMatches(
                  String(parsedBody?.text ?? ""),
                  grammarMatchesOverride,
                ),
              }),
              "utf8",
            );
            res.writeHead(200, {
              ...corsHeadersFrom(upstreamRes, req),
              "content-length": String(payload.length),
            });
            res.end(payload);
            return;
          }

          res.writeHead(upstreamRes.statusCode, upstreamRes.rawHeaders);
          res.end(rawOut);
        });
      },
    );
    upstream.on("error", () => refuse(502));
    if (reqBodyBuf.length > 0) upstream.write(reqBodyBuf);
    upstream.end();
  });
  server.on("connect", (_req, socket) => socket.destroy());
  await new Promise((resolve, reject) => {
    server.on("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });

  return {
    port: server.address().port,
    daemonRequests,
    setOffline(next) {
      offline = next;
    },
    setAiStatusOverride(next) {
      aiStatusOverride = next;
    },
    setOpenAiSettingsOverride(next) {
      openAiSettingsOverride = next;
    },
    setGrammarMatches(next) {
      grammarMatchesOverride = next;
    },
    setGrammarGate(next) {
      grammarGate = next;
    },
    setRoute(pathname, htmlOrFn, host = FIXTURE_HOST) {
      customRoutes.set(routeKey(host, pathname), htmlOrFn);
    },
    clearRequests() {
      daemonRequests.length = 0;
    },
    reset() {
      offline = false;
      aiStatusOverride = null;
      openAiSettingsOverride = null;
      grammarMatchesOverride = null;
      grammarGate = null;
      customRoutes.clear();
      daemonRequests.length = 0;
    },
    stop: async () => {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

export function resolveFirefoxBinary() {
  if (process.env.LEXICON_E2E_FIREFOX) return process.env.LEXICON_E2E_FIREFOX;
  if (process.platform === "win32" && fs.existsSync(CACHED_WINDOWS_FIREFOX)) {
    return CACHED_WINDOWS_FIREFOX;
  }
  const cacheDir = process.env.WEBDRIVER_CACHE_DIR || os.tmpdir();
  // Firefox's Windows self-extractor breaks on spaces in the target path.
  if (process.platform === "win32" && /\s/.test(cacheDir)) {
    throw new Error(
      `The browser cache path contains a space: ${cacheDir}. Set WEBDRIVER_CACHE_DIR to a path without spaces, or set LEXICON_E2E_FIREFOX.`,
    );
  }
  console.log(`No pre-cached Firefox binary found; WebdriverIO will use ${cacheDir}.`);
  return null;
}

export function isCachedWindowsFirefox(binary) {
  return process.platform === "win32" && binary === CACHED_WINDOWS_FIREFOX;
}

export function findShortcutsTo(binary) {
  if (process.platform !== "win32" || !binary) return [];
  const programs = path.join(
    process.env.APPDATA,
    "Microsoft",
    "Windows",
    "Start Menu",
    "Programs",
  );
  if (!fs.existsSync(programs)) return [];
  const target = path.dirname(fs.realpathSync.native(binary)).slice(2) + path.sep;
  return fs
    .readdirSync(programs)
    .filter((name) => /^Firefox.*\.lnk$/i.test(name))
    .map((name) => path.join(programs, name))
    .filter((shortcut) => {
      const bytes = fs.readFileSync(shortcut);
      return bytes.includes(target, 0, "latin1") || bytes.includes(target, 0, "utf16le");
    });
}

export async function launchFirefox(proxyPort, extensionUuid, binary) {
  // Bind geckodriver to the resolved loopback address so it is never exposed on 0.0.0.0
  // and works on IPv6-only localhost configs.
  const { address: driverHost } = await lookup("localhost");
  return remote({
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
          "browser.privateWindowSeparation.enabled": false,
        },
      },
    },
  });
}

export async function inChrome(browser, fn) {
  await browser.setMozContext("chrome");
  try {
    return await fn();
  } finally {
    await browser.setMozContext("content");
  }
}

// Run a function inside the open real toolbar popup via messageManager.
export async function evalPopup(browser, fnSource, arg = null) {
  return browser.executeAsyncScript(
    `const fnSource = arguments[0];
     const arg = arguments[1];
     const done = arguments[2];
     const popup = document.querySelector(".webextension-popup-browser");
     if (!popup) { done({ ok: false, missing: true }); return; }
     const name = "lexicon-e2e:" + Math.random();
     popup.messageManager.addMessageListener(name, function onMsg({ data }) {
       popup.messageManager.removeMessageListener(name, onMsg);
       done(data);
     });
     const script =
       "Promise.resolve().then(() => (" + fnSource + ")(content.document, content, " +
       JSON.stringify(arg) +
       ")).then(" +
       "(value) => sendAsyncMessage(" + JSON.stringify(name) + ", { ok: true, value })," +
       "(err) => sendAsyncMessage(" + JSON.stringify(name) + ", { ok: false, error: String((err && err.message) || err) })" +
       ");";
     popup.messageManager.loadFrameScript("data:," + encodeURIComponent(script), false);`,
    [fnSource, arg],
  ).then((res) => {
    if (res?.missing) return null;
    if (!res?.ok) throw new Error(`Popup eval failed: ${res?.error ?? "unknown error"}`);
    return res.value;
  });
}

export async function readPopup(browser) {
  const state = await evalPopup(
    browser,
    `(doc) => {
      const el = (id) => doc.getElementById(id);
      const center = (node) => {
        if (!node) return null;
        const r = node.getBoundingClientRect();
        return r.width && r.height ? [r.x + r.width / 2, r.y + r.height / 2] : null;
      };
      const code = el("pairing-code");
      const pairBtn = el("pairing-button");
      const lexStatus = el("lex-status");
      if (!lexStatus) return null;
      const dictItems = Array.from(doc.querySelectorAll("#dictionary-list li")).map((li) => ({
        word: li.querySelector(".word")?.textContent?.trim() || "",
        hasRemove: Boolean(li.querySelector(".dictionary-remove")),
      }));
      return {
        url: doc.URL,
        connection: lexStatus.dataset.lexStatus || "",
        statusText: el("status")?.textContent || "",
        engineText: el("engine")?.textContent || "",
        settingsStatus: el("settings-status")?.textContent || "",
        proofreadLanguage: el("proofread-language")?.textContent || "",
        pauseChecked: Boolean(el("pause-proofreading")?.checked),
        pauseDisabled: Boolean(el("pause-proofreading")?.disabled),
        disableSiteChecked: Boolean(el("disable-site")?.checked),
        disableSiteDisabled: Boolean(el("disable-site")?.disabled),
        pairingHidden: Boolean(el("pairing-section")?.hidden),
        message: el("pairing-status")?.textContent || "",
        pairingError: Boolean(el("pairing-status")?.classList.contains("error")),
        code: code?.value || "",
        codeFocused: doc.activeElement === code,
        busy: Boolean(pairBtn?.disabled),
        codeCenter: center(code),
        buttonCenter: center(pairBtn),
        aiNoticeHidden: Boolean(el("ai-setup-notice")?.hidden),
        aiFeedbackText: el("ai-setup-feedback")?.textContent || "",
        aiFeedbackError: Boolean(el("ai-setup-feedback")?.classList.contains("error")),
        aiOpenDisabled: Boolean(el("ai-setup-open")?.disabled),
        aiRecheckDisabled: Boolean(el("ai-setup-recheck")?.disabled),
        dictWords: dictItems.map((i) => i.word),
        dictItems,
        dictStatus: el("dictionary-status")?.textContent || "",
      };
    }`,
  );
  if (!state) return null;
  const rect = await browser.executeScript(
    `const el = document.querySelector(".webextension-popup-browser");
     if (!el) return null;
     const r = el.getBoundingClientRect();
     return [r.x, r.y];`,
    [],
  );
  if (!rect) return null;
  const [left, top] = rect;
  const toWindow = (point) => point && [Math.round(left + point[0]), Math.round(top + point[1])];
  return {
    ...state,
    codeCenter: toWindow(state.codeCenter),
    buttonCenter: toWindow(state.buttonCenter),
  };
}

let widgetAdded = false;

export async function openToolbarPopup(browser, readyPredicate = (s) => Boolean(s?.url)) {
  if (!widgetAdded) {
    await browser.executeScript(
      `const { CustomizableUI } = ChromeUtils.importESModule(
         "moz-src:///browser/components/customizableui/CustomizableUI.sys.mjs");
       CustomizableUI.addWidgetToArea(arguments[0], CustomizableUI.AREA_NAVBAR);`,
      [ACTION_WIDGET_ID],
    );
    widgetAdded = true;
  }
  const existing = await browser.executeScript(
    `return Boolean(document.querySelector(".webextension-popup-browser"));`,
    [],
  );
  if (existing) {
    await closeToolbarPopup(browser);
  }
  const button = await browser.findElement("css selector", `#${ACTION_WIDGET_ID} toolbarbutton`);
  await browser.elementClick(button[ELEMENT_KEY]);
  let previous = null;
  return waitForCondition(async () => {
    const isOpen = await browser.executeScript(
      `return document.querySelector(".webextension-popup-browser")?.closest("panel")?.state === "open";`,
      [],
    );
    const state = await readPopup(browser);
    if (!isOpen || !state || !readyPredicate(state)) return null;
    const layout = JSON.stringify([state.codeCenter, state.buttonCenter, state.url]);
    const settled = layout === previous;
    previous = layout;
    return settled ? state : null;
  }, "the toolbar popup to open and settle");
}

export async function closeToolbarPopup(browser) {
  await browser.executeScript(
    `document.querySelector(".webextension-popup-browser")?.closest("panel")?.hidePopup();`,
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

export async function clickAt(browser, [x, y]) {
  await browser.performActions([
    {
      type: "pointer",
      id: "mouse",
      parameters: { pointerType: "mouse" },
      actions: [
        { type: "pointerMove", duration: 0, origin: "viewport", x: Math.round(x), y: Math.round(y) },
        { type: "pointerDown", button: 0 },
        { type: "pointerUp", button: 0 },
      ],
    },
  ]);
}

export async function moveTo(browser, [x, y]) {
  await browser.performActions([
    {
      type: "pointer",
      id: "mouse",
      parameters: { pointerType: "mouse" },
      actions: [
        { type: "pointerMove", duration: 0, origin: "viewport", x: Math.round(x), y: Math.round(y) },
      ],
    },
  ]);
}

export async function typeKeys(browser, text, sensitive = false) {
  const keys = [...text].flatMap((value) => [
    { type: "keyDown", value },
    { type: "keyUp", value },
  ]);
  await browser.performActions([{ type: "key", id: "keyboard", actions: keys }]).catch((err) => {
    if (sensitive) {
      throw new Error("Firefox rejected keyboard input for a sensitive value.");
    }
    throw err;
  });
}

export async function submitPairingCode(browser, popup, code) {
  await clickAt(browser, popup.codeCenter);
  await waitForCondition(
    async () => (await readPopup(browser))?.codeFocused,
    "the pairing code field to take focus",
  );
  await typeKeys(browser, code, true);
  const typed = await waitForCondition(async () => {
    const state = await readPopup(browser);
    return state?.code === code ? state : null;
  }, "the popup to receive the typed code");
  await clickAt(browser, typed.buttonCenter);
}

export async function pairThroughPopup(browser, extensionUuid, code) {
  await inChrome(browser, async () => {
    const popup = await openToolbarPopup(
      browser,
      (s) => Boolean(s.codeCenter && s.buttonCenter),
    );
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

// BiDi serialization traverses closed shadow roots without opening them.
export async function findNodesByClass(browser, context, className) {
  const { nodes } = await browser.browsingContextLocateNodes({
    context,
    locator: { type: "css", value: "html" },
    serializationOptions: { maxDomDepth: null, includeShadowTree: "all" },
  });
  const found = [];
  const visit = (node, shadowMode) => {
    const classes = node.value?.attributes?.class?.split(/\s+/) ?? [];
    if (classes.includes(className)) {
      found.push({
        sharedId: node.sharedId,
        attributes: node.value.attributes,
        localName: node.value.localName,
        shadowMode,
      });
    }
    for (const child of node.value?.children ?? []) visit(child, shadowMode);
    const root = node.value?.shadowRoot;
    if (root) visit(root, root.value.mode);
  };
  for (const node of nodes) visit(node, null);
  return found;
}

export async function findShadowNodes(browser, context, predicate) {
  const { nodes } = await browser.browsingContextLocateNodes({
    context,
    locator: { type: "css", value: "html" },
    serializationOptions: { maxDomDepth: null, includeShadowTree: "all" },
  });
  const found = [];
  const visit = (node, shadowMode) => {
    if (shadowMode !== null && predicate(node, shadowMode)) {
      found.push({
        sharedId: node.sharedId,
        attributes: node.value?.attributes ?? {},
        localName: node.value?.localName ?? "",
        shadowMode,
      });
    }
    for (const child of node.value?.children ?? []) visit(child, shadowMode);
    const root = node.value?.shadowRoot;
    if (root) visit(root, root.value.mode);
  };
  for (const node of nodes) visit(node, null);
  return found;
}

export async function evalNode(browser, context, sharedId, functionDeclaration, extraArgs = []) {
  const response = await browser.scriptCallFunction({
    functionDeclaration,
    arguments: [{ sharedId }, ...extraArgs.map((value) => ({ type: "string", value: JSON.stringify(value) }))],
    target: { context },
    awaitPromise: false,
  });
  assert.equal(response.type, "success", response.exceptionDetails?.text || "scriptCallFunction failed");
  return response.result.value === undefined ? undefined : JSON.parse(response.result.value);
}

export async function boxOf(browser, context, { sharedId }) {
  return evalNode(
    browser,
    context,
    sharedId,
    `(el) => {
      const r = el.getBoundingClientRect();
      return JSON.stringify({
        left: r.left,
        top: r.top,
        right: r.right,
        bottom: r.bottom,
        width: r.width,
        height: r.height,
        x: r.left + r.width / 2,
        y: r.top + r.height / 2,
        text: (el.textContent || "").trim(),
      });
    }`,
  );
}

export async function waitForVisibleNode(browser, context, className, accept = () => true, timeoutMs = 20_000) {
  return waitForCondition(async () => {
    for (const node of await findNodesByClass(browser, context, className)) {
      if (!accept(node)) continue;
      const box = await boxOf(browser, context, node);
      if (box.width > 0 && box.height > 0) return { ...node, box };
    }
    return null;
  }, `a visible .${className}`, timeoutMs);
}

export async function findVisibleNodes(browser, context, className, accept = () => true) {
  const out = [];
  for (const node of await findNodesByClass(browser, context, className)) {
    if (!accept(node)) continue;
    const box = await boxOf(browser, context, node);
    if (box.width > 0 && box.height > 0) out.push({ ...node, box });
  }
  return out;
}

export async function listBrowsingContexts(browser, rootContext) {
  const tree = await browser.browsingContextGetTree({ root: rootContext });
  const out = [];
  const visit = (ctx) => {
    out.push({ context: ctx.context, url: ctx.url });
    for (const child of ctx.children ?? []) visit(child);
  };
  for (const ctx of tree.contexts ?? []) visit(ctx);
  return out;
}

export async function navigateTo(browser, context, url) {
  await browser.browsingContextNavigate({ context, url, wait: "complete" });
}
