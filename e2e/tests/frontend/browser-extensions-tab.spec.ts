import { expect, test } from "../../fixtures/frontend";

test.describe("Settings Browser Extensions tab", () => {
  test("promotes Browser Extensions to a top-level tab with pairing flow and search routing", async ({
    page,
    viteServer,
  }) => {
    let paired = false;
    await page.route(
      (url) =>
        url.hostname === "127.0.0.1" &&
        (url.port === "8000" || url.port === "18000") &&
        (url.pathname === "/extension/pairing" ||
          url.pathname === "/extension/pairing-code"),
      async (route) => {
        const req = route.request();
        const origin = req.headers()["origin"] || "*";
        const corsHeaders = {
          "access-control-allow-origin": origin,
          "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
          "access-control-allow-headers": "Authorization, Content-Type",
          vary: "Origin",
        };
        if (req.method() === "OPTIONS") {
          await route.fulfill({ status: 204, headers: corsHeaders });
          return;
        }
        const path = new URL(req.url()).pathname;
        if (path === "/extension/pairing" && req.method() === "GET") {
          await route.fulfill({
            status: 200,
            headers: corsHeaders,
            contentType: "application/json",
            body: JSON.stringify({ paired }),
          });
          return;
        }
        if (path === "/extension/pairing-code" && req.method() === "POST") {
          await route.fulfill({
            status: 200,
            headers: corsHeaders,
            contentType: "application/json",
            body: JSON.stringify({ code: "WXYZ-2345" }),
          });
          return;
        }
        if (path === "/extension/pairing" && req.method() === "DELETE") {
          paired = false;
          await route.fulfill({
            status: 200,
            headers: corsHeaders,
            contentType: "application/json",
            body: JSON.stringify({ ok: true }),
          });
          return;
        }
        await route.fallback();
      },
    );

    await page.setViewportSize({ width: 1280, height: 720 });
    await page.addInitScript(() => {
      localStorage.setItem("lexicon:aiSetupDone", "true");
    });
    await page.goto(viteServer.url);

    await page.locator('button[aria-label="Open settings"]').click();
    const dialog = page.locator(
      'div[role="dialog"][aria-labelledby="settings-title"]',
    );
    await expect(dialog).toBeVisible();

    const extensionsTab = dialog
      .locator("nav")
      .getByRole("button", { name: "Browser Extensions", exact: true });
    await expect(extensionsTab).toBeVisible();

    const resetBtn = dialog.getByRole("button", { name: "Reset to Default" });
    await expect(resetBtn).toBeVisible();
    const dialogBox = await dialog.boundingBox();
    const tabBox = await extensionsTab.boundingBox();
    const resetBox = await resetBtn.boundingBox();
    expect(dialogBox).not.toBeNull();
    expect(tabBox).not.toBeNull();
    expect(resetBox).not.toBeNull();
    expect(tabBox!.y + tabBox!.height).toBeLessThanOrEqual(resetBox!.y);
    expect(resetBox!.y + resetBox!.height).toBeLessThanOrEqual(
      dialogBox!.y + dialogBox!.height,
    );

    // About & Feedback no longer contains the browser-extensions card.
    await dialog
      .locator("nav")
      .getByRole("button", { name: "About & Feedback", exact: true })
      .click();
    await expect(
      dialog.locator('[data-setting-key="browser-extensions"]'),
    ).toHaveCount(0);

    // Settings search for "pairing" jumps directly to Browser Extensions.
    const searchInput = dialog.getByRole("textbox", {
      name: "Search settings",
    });
    await searchInput.fill("pairing");
    const searchHit = dialog
      .locator("nav div.absolute button")
      .filter({ hasText: "Browser Extensions" });
    await expect(searchHit).toHaveCount(1);
    await expect(searchHit).not.toContainText("About & Feedback");
    await searchHit.click();

    const card = dialog.locator('[data-setting-key="browser-extensions"]');
    await expect(card).toBeVisible();
    await expect(dialog.locator("h2")).toHaveText("Browser Extensions");
    await expect(card.getByText("Not paired", { exact: true })).toBeVisible();

    await card.getByRole("button", { name: "Generate pairing code" }).click();
    await expect(card.getByTestId("extension-pairing-code")).toHaveText(
      "WXYZ-2345",
    );
  });
});
