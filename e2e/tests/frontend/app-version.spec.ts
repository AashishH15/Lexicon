import fs from "node:fs";
import path from "node:path";
import { expect, test } from "../../fixtures/frontend";
import { FRONTEND_DIR, startViteServer } from "../../fixtures/servers";

function readPackageVersion(): string {
  const pkg = JSON.parse(
    fs.readFileSync(path.join(FRONTEND_DIR, "package.json"), "utf8"),
  ) as { version: string };
  return pkg.version;
}

test.describe("Header app version display", () => {
  test("falls back to frontend/package.json version when VITE_APP_VERSION is unset", async ({
    page,
    viteServer,
  }) => {
    const expected = `v${readPackageVersion()}`;
    await page.addInitScript(() => {
      localStorage.setItem("lexicon:aiSetupDone", "true");
    });
    await page.goto(viteServer.url);

    const versionLabel = page.locator("header > div").first().locator("span.font-mono");
    await expect(versionLabel).toBeVisible();
    await expect(versionLabel).toHaveText(expected);
  });

  test("prefers VITE_APP_VERSION over package.json when set for release builds", async ({
    page,
  }) => {
    const customVite = await startViteServer({
      extraEnv: { VITE_APP_VERSION: "v9.9.9-test" },
    });
    try {
      await page.addInitScript(() => {
        localStorage.setItem("lexicon:aiSetupDone", "true");
      });
      await page.goto(customVite.url);

      const versionLabel = page.locator("header > div").first().locator("span.font-mono");
      await expect(versionLabel).toBeVisible();
      await expect(versionLabel).toHaveText("v9.9.9-test");
    } finally {
      await customVite.stop();
    }
  });
});
