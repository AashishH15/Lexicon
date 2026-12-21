import { expect, test } from "../../fixtures/frontend";

test.describe("Frontend Modals, Persistence & Offline States", () => {
  test("completes OnboardingModal and loads sample draft", async ({
    page,
    viteServer,
  }) => {
    await page.goto(viteServer.url);

    const dialog = page.locator(
      'div[role="dialog"][aria-labelledby="onboarding-title"]',
    );
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("Step 1 of");

    // Step 1 -> 2 -> 3 -> 4
    await dialog.getByRole("button", { name: "Continue" }).click();
    await expect(dialog).toContainText("Language & Typography");
    await dialog.getByRole("button", { name: "Continue" }).click();
    await dialog.getByRole("button", { name: "Continue" }).click();
    await expect(dialog).toContainText("Configure Lex Assistant");

    // Step 4 -> Final step
    await dialog.getByRole("button", { name: "Skip AI Setup" }).click();
    await expect(dialog).toContainText("You're Ready to Write!");

    await dialog
      .getByRole("button", { name: "Start Writing with Sample Draft" })
      .click();
    await expect(dialog).toBeHidden();

    const aiSetupDone = await page.evaluate(() =>
      localStorage.getItem("lexicon:aiSetupDone"),
    );
    expect(aiSetupDone).toBe("true");

    const editor = page.locator(".ProseMirror");
    await expect(editor).toBeVisible();
    const editorText = await editor.innerText();
    expect(editorText.trim().length).toBeGreaterThan(20);
  });

  test("persists Settings preferences across page reload", async ({
    page,
    viteServer,
  }) => {
    await page.addInitScript(() => {
      localStorage.setItem("lexicon:aiSetupDone", "true");
    });
    await page.goto(viteServer.url);

    await page.locator('button[aria-label="Open settings"]').click();
    const settingsDialog = page.locator(
      'div[role="dialog"][aria-labelledby="settings-title"]',
    );
    await expect(settingsDialog).toBeVisible();

    await settingsDialog
      .getByRole("button", { name: "Appearance", exact: true })
      .click();
    await settingsDialog.getByRole("button", { name: "18px" }).click();
    await settingsDialog
      .locator('button[aria-label="Close settings"]')
      .click();
    await expect(settingsDialog).toBeHidden();

    await page.reload();
    await expect(page.locator(".ProseMirror")).toBeVisible();

    const storedFontSize = await page.evaluate(() =>
      localStorage.getItem("lexicon:fontSize"),
    );
    expect(storedFontSize).toBe("18");
  });

  test("restores the autosaved document after reload", async ({
    page,
    viteServer,
  }) => {
    await page.addInitScript(() => {
      localStorage.setItem("lexicon:aiSetupDone", "true");
    });
    await page.goto(viteServer.url);

    const editor = page.locator(".ProseMirror");
    await expect(editor).toBeVisible();
    await editor.click();
    await page.keyboard.type("Autosave survives a reload.");

    await page.reload();
    await expect(page.locator(".ProseMirror")).toContainText(
      "Autosave survives a reload.",
    );
  });

  test("refreshes the bearer token and retries once after a 401", async ({
    page,
    viteServer,
    backendMocks,
  }) => {
    await page.addInitScript(() => {
      localStorage.setItem("lexicon:aiSetupDone", "true");
    });
    // A route registered later runs first. fallback() hands the request to the mock.
    let rejected = false;
    await page.route("**/grammar/check", async (route) => {
      if (!rejected) {
        rejected = true;
        await route.fulfill({
          status: 401,
          contentType: "application/json",
          headers: { "access-control-allow-origin": "*" },
          body: JSON.stringify({ error: "unauthorized" }),
        });
        return;
      }
      await route.fallback();
    });
    await page.goto(viteServer.url);

    const editor = page.locator(".ProseMirror");
    await expect(editor).toBeVisible();
    await editor.click();
    await page.keyboard.type("Retry with errror.");
    await page
      .locator('nav[aria-label="Tool actions"] button')
      .filter({ hasText: /^Proofread/ })
      .click();

    await expect(page.locator('[data-lex-status="issues"]')).toBeVisible();
    expect(rejected).toBe(true);
    const handshakes = backendMocks.requests.filter(
      (r) => r.path === "/auth/handshake",
    );
    expect(handshakes.length).toBeGreaterThanOrEqual(2);
  });

  test("sends no requests to hosts outside loopback during editing and proofreading", async ({
    page,
    viteServer,
  }) => {
    const externalRequests: string[] = [];
    const appOrigin = new URL(viteServer.url).origin;
    page.on("request", (req) => {
      const url = new URL(req.url());
      const isLocal =
        url.protocol === "data:" ||
        url.protocol === "blob:" ||
        url.hostname === "127.0.0.1" ||
        url.hostname === "localhost";
      if (!isLocal && url.origin !== appOrigin) {
        externalRequests.push(req.url());
      }
    });
    await page.addInitScript(() => {
      localStorage.setItem("lexicon:aiSetupDone", "true");
    });
    await page.goto(viteServer.url);

    const editor = page.locator(".ProseMirror");
    await expect(editor).toBeVisible();
    await editor.click();
    await page.keyboard.type("A private errror stays on this device.");
    await page
      .locator('nav[aria-label="Tool actions"] button')
      .filter({ hasText: /^Proofread/ })
      .click();
    await expect(page.locator('[data-lex-status="issues"]')).toBeVisible();
    // Cover the delayed release check that starts a few seconds after load.
    await page.waitForTimeout(3500);

    expect(externalRequests).toEqual([]);
  });

  test("switches LexStatus to no-connection when backend disconnects and recovers on retry", async ({
    page,
    viteServer,
    backendMocks,
  }) => {
    await page.addInitScript(() => {
      localStorage.setItem("lexicon:aiSetupDone", "true");
    });
    await page.goto(viteServer.url);

    const editor = page.locator(".ProseMirror");
    await expect(editor).toBeVisible();
    const proofreadBtn = page
      .locator('nav[aria-label="Tool actions"] button')
      .filter({ hasText: /^Proofread/ });
    await editor.click();
    await page.keyboard.type("Online check with errror.");
    await proofreadBtn.click();

    await expect(page.locator('[data-lex-status="issues"]')).toBeVisible();

    // Toggle Proofread off, drop connection, then re-open Proofread to trigger offline error state.
    await proofreadBtn.click();
    backendMocks.setOffline(true);
    await proofreadBtn.click();

    await expect(
      page.locator('[data-lex-status="no-connection"]'),
    ).toBeVisible();
    const retryBtn = page.getByRole("button", { name: "Retry Engine" });
    await expect(retryBtn).toBeVisible();

    backendMocks.setOffline(false);
    await retryBtn.click();
    await expect(page.locator('[data-lex-status="issues"]')).toBeVisible();
  });
});
