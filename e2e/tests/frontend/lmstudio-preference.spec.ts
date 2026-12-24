import { expect, test } from "../../fixtures/frontend";

const LM_STUDIO_STATUS = {
  ollama_available: false,
  ollama_models: [],
  lmstudio_available: true,
  lmstudio_server_available: true,
  lmstudio_auth_required: false,
  lmstudio_models: ["qwen/qwen3-4b"],
  lmstudio_loaded_models: ["qwen/qwen3-4b"],
  models_ready: {},
  model_key: "2b",
  loaded_model_key: null,
  is_model_loaded: false,
  active_backend: "lmstudio",
  active_model_key: "2b",
  upgrade_available: false,
  tier_upgrades: {},
  active_download: null,
  active_gpu_download: null,
  preference: {
    backend: "lmstudio",
    model_key: "2b",
    ollama_model: "",
    lmstudio_model: "qwen/qwen3-4b",
    lmstudio_url: "http://192.168.1.25:1234",
    lmstudio_api_key_configured: true,
    device: "gpu",
    limit_vram_offload: true,
    proofreading_language: "en-US",
  },
};

test.describe("LM Studio preference token state", () => {
  test("hides the saved token state after the server URL changes", async ({
    page,
    viteServer,
  }) => {
    let savedCleared = false;
    let submittedPreference: Record<string, unknown> | null = null;

    await page.route("**/ai/status", async (route) => {
      const request = route.request();
      if (request.method() === "OPTIONS") {
        await route.fallback();
        return;
      }
      const headers = {
        "access-control-allow-origin": request.headers()["origin"] || "*",
      };
      if (savedCleared) {
        await route.fulfill({
          status: 503,
          headers,
          contentType: "application/json",
          body: JSON.stringify({ error: "status_unavailable" }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        headers,
        contentType: "application/json",
        body: JSON.stringify(LM_STUDIO_STATUS),
      });
    });

    await page.route("**/ai/preference", async (route) => {
      const request = route.request();
      if (request.method() !== "POST") {
        await route.fallback();
        return;
      }
      submittedPreference = request.postDataJSON() as Record<string, unknown>;
      savedCleared = true;
      await route.fulfill({
        status: 200,
        headers: {
          "access-control-allow-origin": request.headers()["origin"] || "*",
        },
        contentType: "application/json",
        body: JSON.stringify({
          ...LM_STUDIO_STATUS.preference,
          lmstudio_url: submittedPreference.lmstudio_url,
          lmstudio_api_key_configured: false,
        }),
      });
    });

    await page.addInitScript(() => {
      localStorage.setItem("lexicon:aiSetupDone", "true");
      localStorage.setItem("lexicon:advanced-open", "true");
      localStorage.setItem("lexicon:provider-open", "lmstudio");
    });
    await page.goto(viteServer.url);
    await expect(page.locator(".ProseMirror")).toBeVisible();

    await page.locator('button[aria-label="Open settings"]').click();
    const settings = page.locator(
      'div[role="dialog"][aria-labelledby="settings-title"]',
    );
    await expect(settings).toBeVisible();
    await settings.getByRole("button", { name: "Lex's Engine" }).click();

    const details = settings.locator("#lmstudio-provider-details");
    const urlInput = details.locator("#lmstudio-server-url");
    const apiKeyInput = details.locator("#lmstudio-api-key");
    const clearButton = details.getByRole("button", {
      name: "Clear",
      exact: true,
    });

    await expect(urlInput).toHaveValue("http://192.168.1.25:1234");
    await expect(clearButton).toBeVisible();
    const plaintextWarning = details.getByRole("status");
    await expect(plaintextWarning).toContainText(/unencrypted HTTP/i);

    await urlInput.fill("http://localhost:1234");
    await expect(plaintextWarning).toHaveCount(0);
    const checkButton = details.getByRole("button", {
      name: "Check",
      exact: true,
    });
    await expect(checkButton).toBeEnabled();
    await checkButton.click();

    await expect.poll(() => submittedPreference).not.toBeNull();
    expect(submittedPreference).toMatchObject({
      lmstudio_url: "http://localhost:1234",
      lmstudio_api_key: null,
    });
    await expect(apiKeyInput).toHaveAttribute(
      "placeholder",
      "Paste the token from Manage Tokens",
    );
    await expect(clearButton).toHaveCount(0);
  });
});
