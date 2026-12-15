import { toolButton } from "../../fixtures/editor";
import { expect, test } from "../../fixtures/frontend";

/** Click Continue in the onboarding footer (not the sidebar Continue tool). */
async function clickOnboardingContinue(
  page: import("@playwright/test").Page,
): Promise<void> {
  const dialog = page.locator('[role="dialog"][aria-labelledby="onboarding-title"]');
  await dialog.getByRole("button", { name: /^Continue$/ }).click();
}

test.describe("Model download and delete", () => {
  test("onboarding download unlocks AI tools once the model is ready", async ({
    page,
    viteServer,
    backendMocks,
  }) => {
    backendMocks.setModelsReady({ "2b": false, "0.8b": false, quality: false });
    await page.goto(viteServer.url);

    const dialog = page.locator('[role="dialog"][aria-labelledby="onboarding-title"]');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText("Step 1 of 5")).toBeVisible();

    // Welcome → Language → Paper → Configure Lex (no GPU step: packages mock is empty).
    await clickOnboardingContinue(page);
    await expect(dialog.getByText("Step 2 of 5")).toBeVisible();
    await clickOnboardingContinue(page);
    await expect(dialog.getByText("Step 3 of 5")).toBeVisible();
    await clickOnboardingContinue(page);
    await expect(dialog.getByText("Step 4 of 5")).toBeVisible();
    await expect(dialog.getByText("Configure Lex Assistant")).toBeVisible();

    // Tools stay locked until a model is on disk.
    await expect(toolButton(page, "Rewrite")).toBeDisabled();

    await dialog.getByRole("button", { name: "Download & Enable Lex" }).click();
    await expect(dialog.getByText(/Downloading model/)).toBeVisible();
    await expect
      .poll(() => backendMocks.requests.some((r) => r.path === "/model/download"))
      .toBe(true);
    await expect
      .poll(() => backendMocks.requests.some((r) => r.path === "/model/status"))
      .toBe(true);

    // When the held /model/download returns ready, the footer swaps to Continue.
    await expect(
      dialog.getByRole("button", { name: /^Continue$/ }),
    ).toBeVisible({ timeout: 15_000 });
    await expect(dialog.getByText("Model ready. AI tools are now enabled.")).toBeVisible();

    await dialog.getByRole("button", { name: /^Continue$/ }).click();
    await expect(dialog.getByText("Step 5 of 5")).toBeVisible();
    await dialog.getByRole("button", { name: "Start Blank Canvas" }).click();
    await expect(dialog).toHaveCount(0);

    await expect(page.locator(".ProseMirror")).toBeVisible();
    await expect(toolButton(page, "Rewrite")).toBeEnabled();
    await expect(page.getByText("AI tools aren’t set up yet")).toHaveCount(0);
  });

  test("Settings delete removes the model and locks AI tools after refresh", async ({
    page,
    viteServer,
    backendMocks,
  }) => {
    await page.addInitScript(() => {
      localStorage.setItem("lexicon:aiSetupDone", "true");
    });
    await page.goto(viteServer.url);
    await expect(page.locator(".ProseMirror")).toBeVisible();
    await expect(toolButton(page, "Rewrite")).toBeEnabled();

    // Deep-link straight to Lex's Engine (same path as the setup banner).
    await page.locator('button[aria-label="Lex\'s Engine settings"]').click();
    const settings = page.locator('div[role="dialog"][aria-labelledby="settings-title"]');
    await expect(settings).toBeVisible();
    await expect(settings.getByRole("heading", { name: "Lex's Engine" })).toBeVisible();
    await expect(page.getByTestId("tier-status-2b")).toBeVisible();

    await page.getByTestId("delete-button-2b").click();
    await expect
      .poll(() =>
        backendMocks.requests.some(
          (r) => r.path === "/model/delete" && r.body?.model_key === "2b",
        ),
      )
      .toBe(true);
    await expect(page.getByTestId("tier-status-2b")).toHaveCount(0);
    await expect(settings.getByText("No model downloaded yet")).toBeVisible();
    await expect(
      settings.getByRole("button", { name: /Download & enable/ }),
    ).toBeVisible();

    await settings.locator('button[aria-label="Close settings"]').click();
    await expect(settings).toHaveCount(0);

    // handleDelete does not fire lexicon:ai-configured when ready flips to false,
    // so the toolbar can stay unlocked until the next status refresh. A reload
    // is the user-visible path that re-reads models_ready.
    await page.reload();
    await expect(page.locator(".ProseMirror")).toBeVisible();
    await expect(toolButton(page, "Rewrite")).toBeDisabled();
    await expect(page.getByText(/AI tools aren’t set up yet/)).toBeVisible();
  });

  test("Cancel stops an in-flight Settings download", async ({
    page,
    viteServer,
    backendMocks,
  }) => {
    backendMocks.setModelsReady({ "2b": false, "0.8b": false, quality: false });
    await page.addInitScript(() => {
      localStorage.setItem("lexicon:aiSetupDone", "true");
    });
    await page.goto(viteServer.url);
    await expect(toolButton(page, "Rewrite")).toBeDisabled();

    // The header engine chip is hidden until a model is installed; use the setup CTA.
    await page.getByRole("button", { name: "Set up AI" }).click();
    const settings = page.locator('div[role="dialog"][aria-labelledby="settings-title"]');
    await expect(settings.getByRole("heading", { name: "Lex's Engine" })).toBeVisible();
    await settings.getByRole("button", { name: /Download & enable/ }).click();
    await expect(settings.getByText(/Downloading model/)).toBeVisible();
    await settings.getByRole("button", { name: "Cancel", exact: true }).click();

    await expect
      .poll(() => backendMocks.requests.some((r) => r.path === "/model/cancel"))
      .toBe(true);
    await expect(settings.getByText(/Downloading model/)).toHaveCount(0);
    await expect(
      settings.getByRole("button", { name: /Download & enable/ }),
    ).toBeVisible();
    await expect(page.getByTestId("tier-status-2b")).toHaveCount(0);

    await settings.locator('button[aria-label="Close settings"]').click();
    await expect(toolButton(page, "Rewrite")).toBeDisabled();
  });
});
