import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const E2E_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(E2E_DIR, "..");
const CHROME_BUILD_SCRIPT = path.join(REPO_ROOT, "extension", "chrome", "build.mjs");

export default async function globalSetup() {
  // Always keep unpacked Chrome dist synced before extension/full matrix runs.
  execFileSync(process.execPath, [CHROME_BUILD_SCRIPT], {
    cwd: REPO_ROOT,
    stdio: "inherit",
  });
}
