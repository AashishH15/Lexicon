import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const FRONTEND_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

function readJson(relativePath) {
  return JSON.parse(readFileSync(resolve(FRONTEND_DIR, relativePath), "utf8"));
}

function readCargoPackageVersion(tomlText) {
  const lines = tomlText.split(/\r?\n/);
  let inPackage = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith("[")) {
      if (inPackage) break;
      inPackage = trimmed === "[package]";
      continue;
    }
    if (!inPackage) continue;
    const match = trimmed.match(/^version\s*=\s*"([^"]+)"$/);
    if (match) return match[1];
  }
  return null;
}

describe("Desktop app version parity", () => {
  it("keeps package.json, package-lock.json, tauri.conf.json, and Cargo.toml on the same semver", () => {
    const packageJson = readJson("package.json");
    const packageLock = readJson("package-lock.json");
    const tauriConfig = readJson("src-tauri/tauri.conf.json");
    const cargoToml = readFileSync(
      resolve(FRONTEND_DIR, "src-tauri/Cargo.toml"),
      "utf8"
    );

    const versions = {
      "frontend/package.json": packageJson.version,
      "frontend/package-lock.json (root)": packageLock.version,
      'frontend/package-lock.json (packages[""])':
        packageLock.packages?.[""]?.version,
      "frontend/src-tauri/tauri.conf.json": tauriConfig.version,
      "frontend/src-tauri/Cargo.toml": readCargoPackageVersion(cargoToml),
    };

    for (const [label, version] of Object.entries(versions)) {
      expect(version, `${label} must be valid semver`).toMatch(SEMVER_RE);
    }

    const expected = tauriConfig.version;
    expect(versions).toEqual({
      "frontend/package.json": expected,
      "frontend/package-lock.json (root)": expected,
      'frontend/package-lock.json (packages[""])': expected,
      "frontend/src-tauri/tauri.conf.json": expected,
      "frontend/src-tauri/Cargo.toml": expected,
    });
  });
});
