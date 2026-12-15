import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "..", "..", "..");

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      if (!addr || typeof addr === "string") {
        srv.close();
        reject(new Error("Could not allocate free port"));
        return;
      }
      srv.close(() => resolve(addr.port));
    });
  });
}

function resolveTauriBinary() {
  if (process.env.TAURI_BINARY_PATH) {
    return path.resolve(process.env.TAURI_BINARY_PATH);
  }
  const exe = process.platform === "win32" ? "lexicon.exe" : "lexicon";
  const debugBin = path.join(
    REPO_ROOT,
    "frontend",
    "src-tauri",
    "target",
    "debug",
    exe,
  );
  if (fs.existsSync(debugBin)) return debugBin;
  const releaseBin = path.join(
    REPO_ROOT,
    "frontend",
    "src-tauri",
    "target",
    "release",
    exe,
  );
  if (fs.existsSync(releaseBin)) return releaseBin;
  throw new Error(
    `Compiled Tauri binary not found. Set TAURI_BINARY_PATH or build ${debugBin}.`,
  );
}

async function waitForDriver(baseUrl, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/status`);
      if (res.ok) return;
    } catch {
      // Wait for tauri-driver to bind port
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`tauri-driver did not respond at ${baseUrl} within ${timeoutMs}ms`);
}

async function webdriver(baseUrl, method, endpoint, body) {
  const res = await fetch(`${baseUrl}${endpoint}`, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`WebDriver ${method} ${endpoint} -> ${res.status}: ${JSON.stringify(payload)}`);
  }
  return payload.value;
}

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
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(
    `Timed out waiting for ${description}${lastError ? `: ${lastError.message}` : ""}`,
  );
}

async function main() {
  const binary = resolveTauriBinary();
  const driverBin = process.env.TAURI_DRIVER_BIN || "tauri-driver";
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;

  const driverProc = spawn(driverBin, ["--port", String(port)], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  let driverLogs = "";
  driverProc.stdout?.on("data", (d) => {
    driverLogs += d.toString();
  });
  driverProc.stderr?.on("data", (d) => {
    driverLogs += d.toString();
  });

  let sessionId = null;
  try {
    await waitForDriver(baseUrl);
    const session = await webdriver(baseUrl, "POST", "/session", {
      capabilities: {
        alwaysMatch: {
          "tauri:options": {
            application: binary,
          },
        },
      },
    });
    sessionId = session.sessionId;
    assert.ok(sessionId, "WebDriver session ID should be non-empty");

    const title = await waitForCondition(async () => {
      const t = await webdriver(baseUrl, "GET", `/session/${sessionId}/title`);
      return t && t.includes("Lexicon") ? t : null;
    }, "window title Lexicon");
    assert.match(title, /Lexicon/);

    // Verify WebView mounted the React shell cleanly (either OnboardingModal or TipTap editor).
    const rootNode = await waitForCondition(async () => {
      return webdriver(baseUrl, "POST", `/session/${sessionId}/element`, {
        using: "css selector",
        value: ".ProseMirror, [aria-labelledby='onboarding-title']",
      });
    }, "Lexicon React shell root element");
    assert.ok(rootNode, "Expected editor or onboarding modal element to mount");

    console.log(`[tauri-driver] Smoke check passed for ${binary} (title="${title}").`);
  } catch (err) {
    console.error("[tauri-driver] Logs:\n", driverLogs);
    throw err;
  } finally {
    if (sessionId) {
      await webdriver(baseUrl, "DELETE", `/session/${sessionId}`).catch(() => {});
    }
    driverProc.kill("SIGTERM");
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
