// Chrome manifest invariants. Runs the build and checks the staged dist.
// Run: node --test extension/tests/

import test from "node:test";
import assert from "node:assert/strict";

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const EXTENSION_DIR = join(dirname(fileURLToPath(import.meta.url)), "..");
const CHROME_DIR = join(EXTENSION_DIR, "chrome");
const DIST_DIR = join(CHROME_DIR, "dist");

const build = spawnSync("node", ["build.mjs"], { cwd: CHROME_DIR });
assert.equal(build.status, 0, "chrome build.mjs failed:\n" + build.stderr);

const manifest = JSON.parse(
  readFileSync(join(CHROME_DIR, "manifest.json"), "utf-8"),
);

// Same algorithm as extension/tools/extension_id.py.
function extensionIdFromKey(spkiB64) {
  const digest = createHash("sha256").update(Buffer.from(spkiB64, "base64")).digest();
  const alphabet = "abcdefghijklmnop";
  let id = "";
  for (let i = 0; i < 16; i++) {
    id += alphabet[(digest[i] >> 4) & 0xf] + alphabet[digest[i] & 0xf];
  }
  return id;
}

test("manifest is MV3 with semver version and pinned key", () => {
  assert.equal(manifest.manifest_version, 3);
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
  assert.equal(typeof manifest.key, "string");
  assert.ok(manifest.key.length > 0);
});

test("manifest uses the Lexicon logo for extension and toolbar icons", () => {
  const expected = {
    16: "icons/icon-16.png",
    32: "icons/icon-32.png",
    48: "icons/icon-48.png",
    128: "icons/icon-128.png",
  };
  assert.deepEqual(manifest.icons, expected);
  assert.deepEqual(manifest.action.default_icon, expected);
  for (const file of Object.values(expected)) {
    assert.ok(existsSync(join(DIST_DIR, file)), `missing icon: ${file}`);
  }
});

test("pinned extension ID still matches the key in the manifest", () => {
  // The backend pins this ID in its CORS allowlist.
  assert.equal(
    extensionIdFromKey(manifest.key),
    "mpobgieneiepladgdcdmjneggffjaoai",
  );
});

test("popup and background are wired", () => {
  assert.equal(manifest.action.default_popup, "popup.html");
  assert.equal(manifest.background.service_worker, "background.js");
  assert.equal(manifest.background.type, "module");
  const popup = readFileSync(join(EXTENSION_DIR, "shared", "popup.html"), "utf-8");
  assert.match(popup, /id="pause-proofreading"/);
  assert.match(popup, /id="disable-site"/);
  assert.match(popup, /id="field-select"/);
  assert.match(popup, /id="dictionary-word"/);
  assert.match(popup, /id="dictionary-list"/);
  assert.match(popup, /Hover it\s+to reveal Tone/);
  assert.match(popup, /class="legacy-ai" hidden/);
});

test("proofread shortcut command is declared", () => {
  assert.ok(manifest.commands["lexicon-proofread"]);
  assert.equal(manifest.commands["lexicon-proofread"].description, "Proofread the focused text field");
  assert.ok(manifest.commands["lexicon-proofread"].suggested_key.default);
});

test("content scripts run on all sites and matching editor frames", () => {
  const matches = manifest.content_scripts.flatMap((cs) => cs.matches);
  assert.deepEqual(matches, ["<all_urls>"]);
  assert.equal(manifest.content_scripts[0].all_frames, true);
  assert.equal(manifest.content_scripts[0].match_about_blank, true);
  assert.equal(manifest.content_scripts[0].match_origin_as_fallback, true);
  assert.deepEqual(manifest.content_scripts.flatMap((cs) => cs.js), [
    "vendor/browser-polyfill.js",
    "lexStatus.js",
    "detectEditable.js",
    "squiggle.js",
    "suggestions.js",
    "content.js",
  ]);
});

test("required permissions stay minimal with no extra host permissions", () => {
  assert.deepEqual(manifest.permissions.sort(), ["activeTab", "storage"]);
  assert.equal("host_permissions" in manifest, false, "no required host permissions");
  assert.equal(
    "optional_host_permissions" in manifest,
    false,
    "no unused optional host permissions",
  );
});

test("status icons are web-accessible to content-page badges", () => {
  const resources = manifest.web_accessible_resources?.flatMap(
    (entry) => entry.resources,
  );
  for (const icon of [
    "lex-idle.svg",
    "lex-checking.svg",
    "lex-disabled.svg",
    "lex-no-connection.svg",
    "lex-issues.svg",
    "lex-error.svg",
    "lex-all-clear.svg",
  ]) {
    assert.ok(resources?.includes(`icons/${icon}`), `missing resource: ${icon}`);
    assert.ok(existsSync(join(DIST_DIR, "icons", icon)), `missing dist icon: ${icon}`);
  }
});

test("every referenced file exists in the staged dist", () => {
  const referenced = [
    manifest.action.default_popup,
    manifest.background.service_worker,
    ...manifest.content_scripts.flatMap((cs) => cs.js),
  ];
  for (const file of referenced) {
    assert.ok(existsSync(join(DIST_DIR, file)), `missing dist file: ${file}`);
  }
});

test("build whitelist covers every popup asset and the vendored polyfill", () => {
  const popupSource = readFileSync(join(EXTENSION_DIR, "shared", "popup.html"), "utf-8");
  const imports = [...popupSource.matchAll(/src="([^"]+)"/g)].map((m) => m[1]);
  const popupModule = readFileSync(
    join(EXTENSION_DIR, "shared", "popup.js"),
    "utf-8",
  );
  for (const m of popupModule.matchAll(/from "\.\/([^"]+)"/g)) {
    imports.push(m[1]);
  }
  const shipList = readFileSync(join(CHROME_DIR, "build.mjs"), "utf-8");
  for (const src of imports) {
    assert.ok(existsSync(join(DIST_DIR, src)), `missing dist asset: ${src}`);
    assert.ok(shipList.includes(`"${src}"`), `build.mjs whitelist misses popup asset: ${src}`);
  }
});

test("store zip exists and contains POSIX-path dist contents; cws zip strips key", () => {
  const zipPath = join(EXTENSION_DIR, "dist", `lexicon-chrome-${manifest.version}.zip`);
  const cwsZipPath = join(EXTENSION_DIR, "dist", `lexicon-chrome-${manifest.version}-cws.zip`);
  assert.ok(existsSync(zipPath), "chrome zip was not produced");
  assert.ok(existsSync(cwsZipPath), "chrome cws zip was not produced");

  const inspect = spawnSync(
    "python",
    [
      "-c",
      `import json, sys, zipfile
for path, expect_key in [(sys.argv[1], True), (sys.argv[2], False)]:
    with zipfile.ZipFile(path) as z:
        names = z.namelist()
        assert "manifest.json" in names, f"missing root manifest in {path}"
        assert all("\\\\" not in n for n in names), f"backslash entry in {path}"
        m = json.loads(z.read("manifest.json").decode("utf-8"))
        assert ("key" in m) == expect_key, f"unexpected key presence in {path}: {'key' in m}"`,
      zipPath,
      cwsZipPath,
    ],
    { encoding: "utf-8" },
  );
  assert.equal(inspect.status, 0, inspect.stderr || inspect.stdout);
});

test("store package carries Lexicon and third-party license notices", () => {
  for (const file of [
    "LICENSE",
    "THIRD_PARTY_NOTICES.md",
    "vendor/LICENSE-MPL-2.0.txt",
  ]) {
    assert.ok(existsSync(join(DIST_DIR, file)), `missing license notice: ${file}`);
  }
});
