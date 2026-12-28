// Source checks for popup UI details that have no DOM harness.
// Run: node --test extension/tests/

import test from "node:test";
import assert from "node:assert/strict";

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const source = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "..", "shared", "popup.js"),
  "utf-8",
);

test("dictionary remove uses the Phosphor trash icon", () => {
  assert.ok(source.includes("M216,48H40"));
  assert.ok(!source.includes('remove.textContent = "Remove"'));
});

test("dictionary remove keeps its accessible name", () => {
  assert.ok(source.includes("from dictionary"));
});

test("settings controls are not blocked by backend connection state", () => {
  assert.ok(!source.includes('monitorState === "connected" && aiStatusSettled'));
  assert.ok(source.includes("const controlsReady = settingsLoaded;"));
});

test("Firefox popup shows a pairing code form", () => {
  const html = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "..", "shared", "popup.html"),
    "utf-8",
  );
  assert.ok(html.includes('id="pairing-section"'));
  assert.ok(html.includes('id="pairing-code"'));
  assert.ok(html.includes('id="pairing-button"'));
  assert.ok(source.includes("moz-extension://"));
  assert.ok(source.includes("lexicon:pair"));
  assert.ok(source.includes("Pairing required"));
  assert.ok(source.includes("pairing-required"));
  const css = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "..", "shared", "popup.css"),
    "utf-8",
  );
  assert.ok(css.includes(".lex-status.pairing-required .status"));
});

test("unconfigured AI notice exposes actionable controls and in-flight guards", () => {
  const html = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "..", "shared", "popup.html"),
    "utf-8",
  );
  assert.ok(html.includes('id="ai-setup-notice"'));
  assert.ok(html.includes('id="ai-setup-open"'));
  assert.ok(html.includes('id="ai-setup-recheck"'));
  assert.ok(html.includes('id="ai-setup-feedback"'));
  assert.ok(html.includes("AI tools are not configured. Proofreading still works."));
  assert.ok(html.includes("Open Lexicon Settings"));
  assert.ok(html.includes("Check again"));
  assert.ok(source.includes("lexicon:open-ai-settings"));
  assert.ok(source.includes("aiSetupOpenBtn.disabled = true"));
  assert.ok(source.includes("aiSetupRecheckBtn.disabled = true"));
  assert.ok(source.includes("aiSetupFeedbackEl.textContent ="));
  assert.ok(!/aiSetup\w*El\.innerHTML/.test(source));
});

test("popup.js imported modules provide all requested named exports", async () => {
  const sharedDir = join(dirname(fileURLToPath(import.meta.url)), "..", "shared");
  const importRegex = /import\s*\{([^}]+)\}\s*from\s*["'](\.[^"']+)["']/g;
  let match;
  while ((match = importRegex.exec(source)) !== null) {
    const rawImports = match[1];
    const specifier = match[2];
    const targetModule = await import(new URL(specifier, `file://${join(sharedDir, "popup.js").replace(/\\/g, "/")}`).href);
    const importedNames = rawImports
      .split(",")
      .map((s) => s.trim().split(/\s+as\s+/)[0].trim())
      .filter(Boolean);
    for (const name of importedNames) {
      assert.ok(
        name in targetModule,
        `popup.js imports '${name}' from '${specifier}', but '${specifier}' does not export it`,
      );
    }
  }
});

test("popup routes proofread and rewrite through background, fails closed, and enforces MAX_TEXT_CHARS", () => {
  assert.ok(!/\bcheckGrammar\s*\(/.test(source));
  assert.ok(!/\btransformText\s*\(/.test(source));
  assert.ok(source.includes('type: "lexicon:check-text"'));
  assert.ok(source.includes('type: "lexicon:transform-text"'));
  assert.ok(/const MAX_TEXT_CHARS = 50_000;/.test(source));
  assert.ok(/if\s*\(\s*!settingsLoaded\s*\)/.test(source));
  assert.ok(/settings\s*=\s*\{[^}]*paused:\s*true[^}]*siteDisabled:\s*true/s.test(source));
  assert.ok(source.includes("settings-not-ready"));
  assert.ok(/retryCount\s*<\s*10/.test(source));
  assert.ok(/,\s*200\s*\)/.test(source));
  const refreshBody = source.slice(
    source.indexOf("async function refreshField"),
    source.indexOf("function clearResults"),
  );
  assert.ok(refreshBody.indexOf("fieldSelectEl.disabled = false") > refreshBody.indexOf("Array.isArray(response.fields)"));
});

