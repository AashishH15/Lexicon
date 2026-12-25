import type { APIRequestContext } from "@playwright/test";
import { expect, test, type FullstackEnv } from "../../fixtures/fullstack";

// Chrome derives this ID from the `key` field in extension/chrome/manifest.json.
// backend/main.py pins the same origin in EXTENSION_ORIGINS.
const PINNED_EXTENSION_ORIGIN = "chrome-extension://egcfmlgpcidpanppnampkkdknogccpjg";
const FIREFOX_EXTENSION_ORIGIN =
  "moz-extension://9a08d798-af1b-4572-95ab-9d6866517ade";

async function fetchBearerToken(
  request: APIRequestContext,
  env: FullstackEnv,
): Promise<string> {
  const res = await request.post(`${env.backendUrl}/auth/handshake`, {
    headers: { Origin: env.frontendUrl },
  });
  expect(res.status()).toBe(200);
  return ((await res.json()) as { token: string }).token;
}

test.describe("Full-Stack Backend + Frontend Integration", () => {
  test("rejects bad tokens and untrusted handshake origins, and accepts trusted callers", async ({
    request,
    fullstackEnv,
  }) => {
    const { backendUrl } = fullstackEnv;

    // Public probes stay open without a token.
    expect((await request.get(`${backendUrl}/health`)).status()).toBe(200);
    expect((await request.get(`${backendUrl}/extension/ping`)).status()).toBe(200);

    // A wrong token is not the same as a missing token.
    const badToken = await request.get(`${backendUrl}/dictionary`, {
      headers: { Authorization: "Bearer not-the-real-token" },
    });
    expect(badToken.status()).toBe(401);

    // The handshake must refuse origins outside the allow list, including no origin.
    const evilHandshake = await request.post(`${backendUrl}/auth/handshake`, {
      headers: { Origin: "https://evil.example" },
    });
    expect(evilHandshake.status()).toBe(403);
    expect(await evilHandshake.text()).not.toMatch(/"token"/);
    const noOriginHandshake = await request.post(`${backendUrl}/auth/handshake`);
    expect(noOriginHandshake.status()).toBe(403);
    const otherExtensionHandshake = await request.post(`${backendUrl}/auth/handshake`, {
      headers: { Origin: "chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" },
    });
    expect(otherExtensionHandshake.status()).toBe(403);
    // Firefox origins have CORS for paired API calls, but no token issuance.
    const firefoxHandshake = await request.post(`${backendUrl}/auth/handshake`, {
      headers: { Origin: FIREFOX_EXTENSION_ORIGIN },
    });
    expect(firefoxHandshake.status()).toBe(403);
    expect(await firefoxHandshake.text()).not.toMatch(/"token"/);
    expect(firefoxHandshake.headers()["access-control-allow-origin"]).toBe(
      FIREFOX_EXTENSION_ORIGIN,
    );

    // The pinned Chrome extension origin gets a token and a matching CORS header.
    const extHandshake = await request.post(`${backendUrl}/auth/handshake`, {
      headers: { Origin: PINNED_EXTENSION_ORIGIN },
    });
    expect(extHandshake.status()).toBe(200);
    expect(extHandshake.headers()["access-control-allow-origin"]).toBe(
      PINNED_EXTENSION_ORIGIN,
    );
    const extToken = ((await extHandshake.json()) as { token: string }).token;

    // A valid desktop token reaches a protected endpoint.
    const token = await fetchBearerToken(request, fullstackEnv);
    expect(extToken).not.toBe(token);
    const ok = await request.get(`${backendUrl}/dictionary`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(ok.status()).toBe(200);

    // The extension token reaches allowed routes and cannot mutate desktop settings.
    const extDictionary = await request.get(`${backendUrl}/dictionary`, {
      headers: { Authorization: `Bearer ${extToken}` },
    });
    expect(extDictionary.status()).toBe(200);
    for (const path of [
      "/ai/preference",
      "/proofreading/language",
      "/model/cancel",
    ]) {
      const forbidden = await request.post(`${backendUrl}${path}`, {
        headers: {
          Authorization: `Bearer ${extToken}`,
          Origin: PINNED_EXTENSION_ORIGIN,
        },
        data: {},
      });
      expect(forbidden.status()).toBe(403);
      expect(await forbidden.text()).not.toMatch(/"token"/);
      expect(forbidden.headers()["access-control-allow-origin"]).toBe(
        PINNED_EXTENSION_ORIGIN,
      );
    }
  });

  test("pairs a Firefox extension with a one-time code and revokes it", async ({
    request,
    fullstackEnv,
  }) => {
    const { backendUrl } = fullstackEnv;
    const desktopToken = await fetchBearerToken(request, fullstackEnv);
    const desktopHeaders = { Authorization: `Bearer ${desktopToken}` };

    const codeRes = await request.post(`${backendUrl}/extension/pairing-code`, {
      headers: desktopHeaders,
    });
    expect(codeRes.status()).toBe(200);
    const { code } = (await codeRes.json()) as { code: string };
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);

    const pairRes = await request.post(`${backendUrl}/auth/pair`, {
      headers: { Origin: FIREFOX_EXTENSION_ORIGIN },
      data: { code },
    });
    expect(pairRes.status()).toBe(200);
    expect(pairRes.headers()["access-control-allow-origin"]).toBe(
      FIREFOX_EXTENSION_ORIGIN,
    );
    const paired = (await pairRes.json()) as { token: string; scope: string };
    expect(paired.scope).toBe("extension");
    expect(paired.token).not.toBe(desktopToken);

    const reused = await request.post(`${backendUrl}/auth/pair`, {
      headers: { Origin: FIREFOX_EXTENSION_ORIGIN },
      data: { code },
    });
    expect(reused.status()).toBe(403);
    expect(await reused.text()).not.toMatch(/"token"/);

    const dictionary = await request.get(`${backendUrl}/dictionary`, {
      headers: {
        Authorization: `Bearer ${paired.token}`,
        Origin: FIREFOX_EXTENSION_ORIGIN,
      },
    });
    expect(dictionary.status()).toBe(200);
    const forbidden = await request.post(`${backendUrl}/ai/preference`, {
      headers: {
        Authorization: `Bearer ${paired.token}`,
        Origin: FIREFOX_EXTENSION_ORIGIN,
      },
      data: { backend: "bundled" },
    });
    expect(forbidden.status()).toBe(403);

    const revoke = await request.delete(`${backendUrl}/extension/pairing`, {
      headers: desktopHeaders,
    });
    expect(revoke.status()).toBe(200);
    const revoked = await request.get(`${backendUrl}/dictionary`, {
      headers: {
        Authorization: `Bearer ${paired.token}`,
        Origin: FIREFOX_EXTENSION_ORIGIN,
      },
    });
    expect(revoked.status()).toBe(401);
  });

  test("generates and revokes a Firefox pairing code from Settings", async ({
    page,
    request,
    fullstackEnv,
  }) => {
    await page.addInitScript(() => {
      localStorage.setItem("lexicon:aiSetupDone", "true");
    });
    await page.goto(fullstackEnv.frontendUrl);
    await page.locator('button[aria-label="Open settings"]').click();
    const settingsDialog = page.locator(
      'div[role="dialog"][aria-labelledby="settings-title"]',
    );
    await expect(settingsDialog).toBeVisible();
    await settingsDialog
      .getByRole("button", { name: "Browser Extensions" })
      .click();
    const card = settingsDialog.locator(
      '[data-setting-key="browser-extensions"]',
    );
    await expect(card.getByText("Not paired", { exact: true })).toBeVisible();
    await card
      .getByRole("button", { name: "Generate pairing code" })
      .click();
    const codeEl = card.getByTestId("extension-pairing-code");
    await expect(codeEl).toHaveText(
      /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/,
    );
    const code = ((await codeEl.textContent()) || "").trim();

    const pairRes = await request.post(`${fullstackEnv.backendUrl}/auth/pair`, {
      headers: { Origin: FIREFOX_EXTENSION_ORIGIN },
      data: { code },
    });
    expect(pairRes.status()).toBe(200);
    const paired = (await pairRes.json()) as { token: string };

    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(card.getByText("Paired", { exact: true })).toBeVisible();
    await card.getByRole("button", { name: "Revoke pairing" }).click();
    await expect(card.getByText("Not paired", { exact: true })).toBeVisible();

    const revoked = await request.get(`${fullstackEnv.backendUrl}/dictionary`, {
      headers: {
        Authorization: `Bearer ${paired.token}`,
        Origin: FIREFOX_EXTENSION_ORIGIN,
      },
    });
    expect(revoked.status()).toBe(401);
  });

  test("packaged backend rejects local and Tauri handshake origins", async ({
    request,
    packagedBackendEnv,
  }) => {
    const { backendUrl } = packagedBackendEnv;
    const localOrigins = [
      "http://localhost",
      "http://localhost:5173",
      "http://127.0.0.1:5173",
      "http://localhost:8000",
      "http://localhost:18000",
    ];
    for (const origin of localOrigins) {
      const res = await request.post(`${backendUrl}/auth/handshake`, {
        headers: { Origin: origin },
      });
      expect(res.status()).toBe(403);
      expect(await res.text()).not.toMatch(/"token"/);
      expect(res.headers()["access-control-allow-origin"]).toBeUndefined();
    }

    const firefoxRes = await request.post(`${backendUrl}/auth/handshake`, {
      headers: { Origin: FIREFOX_EXTENSION_ORIGIN },
    });
    expect(firefoxRes.status()).toBe(403);
    expect(await firefoxRes.text()).not.toMatch(/"token"/);

    const tauriOrigins = [
      "tauri://localhost",
      "http://tauri.localhost",
      "https://tauri.localhost",
    ];
    for (const origin of tauriOrigins) {
      const res = await request.post(`${backendUrl}/auth/handshake`, {
        headers: { Origin: origin },
      });
      expect(res.status()).toBe(403);
      expect(await res.text()).not.toMatch(/"token"/);
      // CORS still lets the desktop WebView send bearer requests.
      expect(res.headers()["access-control-allow-origin"]).toBe(origin);
    }

    const extRes = await request.post(`${backendUrl}/auth/handshake`, {
      headers: { Origin: PINNED_EXTENSION_ORIGIN },
    });
    expect(extRes.status()).toBe(200);
    expect(extRes.headers()["access-control-allow-origin"]).toBe(
      PINNED_EXTENSION_ORIGIN,
    );
    const token = ((await extRes.json()) as { token: string }).token;
    const dict = await request.get(`${backendUrl}/dictionary`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(dict.status()).toBe(200);

    const forbidden = await request.post(`${backendUrl}/ai/preference`, {
      headers: { Authorization: `Bearer ${token}` },
      data: { backend: "bundled" },
    });
    expect(forbidden.status()).toBe(403);
  });

  test("applies dictionary words to /grammar/check through the real pipeline", async ({
    request,
    fullstackEnv,
  }) => {
    const { backendUrl } = fullstackEnv;
    const headers = { Authorization: `Bearer ${await fetchBearerToken(request, fullstackEnv)}` };
    const check = async () => {
      const res = await request.post(`${backendUrl}/grammar/check`, {
        headers,
        data: { text: "An errror here.", language: "en-US" },
      });
      expect(res.status()).toBe(200);
      return ((await res.json()) as { matches: unknown[] }).matches;
    };

    expect(await check()).toHaveLength(1);

    const add = await request.post(`${backendUrl}/dictionary/add`, {
      headers,
      data: { word: "errror" },
    });
    expect(add.status()).toBe(200);
    expect(await check()).toHaveLength(0);

    const remove = await request.post(`${backendUrl}/dictionary/remove`, {
      headers,
      data: { word: "errror" },
    });
    expect(remove.status()).toBe(200);
    expect(await check()).toHaveLength(1);
  });

  test("enforces bearer auth and strict loopback CORS on real FastAPI server", async ({
    request,
    fullstackEnv,
  }) => {
    const unauthRes = await request.post(`${fullstackEnv.backendUrl}/grammar/check`, {
      data: { text: "Hello errror", language: "en-US" },
    });
    expect(unauthRes.status()).toBe(401);

    const handshakeRes = await request.post(
      `${fullstackEnv.backendUrl}/auth/handshake`,
      {
        headers: { Origin: fullstackEnv.frontendUrl },
      },
    );
    expect(handshakeRes.status()).toBe(200);
    expect(handshakeRes.headers()["access-control-allow-origin"]).toBe(
      fullstackEnv.frontendUrl,
    );
    const handshakeJson = (await handshakeRes.json()) as {
      ok?: boolean;
      token?: string;
    };
    expect(handshakeJson.ok).toBe(true);
    expect(typeof handshakeJson.token).toBe("string");

    const preflightRes = await request.fetch(
      `${fullstackEnv.backendUrl}/dictionary/add`,
      {
        method: "OPTIONS",
        headers: {
          Origin: fullstackEnv.frontendUrl,
          "Access-Control-Request-Method": "POST",
        },
      },
    );
    expect(preflightRes.status()).toBeLessThan(400);
    expect(preflightRes.headers()["access-control-allow-origin"]).toBe(
      fullstackEnv.frontendUrl,
    );

    const evilRes = await request.get(`${fullstackEnv.backendUrl}/health`, {
      headers: { Origin: "https://evil.example" },
    });
    expect(evilRes.headers()["access-control-allow-origin"]).not.toBe(
      "https://evil.example",
    );
  });

  test("persists dictionary words and AI tier preference across reload against real daemon", async ({
    page,
    fullstackEnv,
  }) => {
    await page.addInitScript(() => {
      localStorage.setItem("lexicon:aiSetupDone", "true");
    });
    await page.goto(fullstackEnv.frontendUrl);

    const editor = page.locator(".ProseMirror");
    await expect(editor).toBeVisible();

    const rewriteBtn = page
      .locator('nav[aria-label="Tool actions"] button')
      .filter({ hasText: /^Rewrite$/ });
    await expect(rewriteBtn).toBeEnabled();

    // Open Settings -> Your Dictionary -> add a custom word
    await page.locator('button[aria-label="Open settings"]').click();
    const settingsDialog = page.locator(
      'div[role="dialog"][aria-labelledby="settings-title"]',
    );
    await expect(settingsDialog).toBeVisible();

    await settingsDialog.getByRole("button", { name: "Your Dictionary" }).click();
    await settingsDialog
      .locator('input[aria-label="Add a word to the dictionary"]')
      .fill("kubernetese2e");
    await settingsDialog
      .locator('button[aria-label="Add word to dictionary"]')
      .click();
    await expect(settingsDialog).toContainText("kubernetese2e");

    // Switch tier preference in Lex's Engine tab
    await settingsDialog.getByRole("button", { name: "Lex's Engine" }).click();
    const fastTierCard = settingsDialog
      .locator('[role="button"][aria-pressed]')
      .filter({ has: page.getByTestId("vram-recommend-0.8b") });
    await fastTierCard.click();
    await expect(fastTierCard).toHaveAttribute("aria-pressed", "true");

    await settingsDialog
      .locator('button[aria-label="Close settings"]')
      .click();

    await page.reload();
    await expect(page.locator(".ProseMirror")).toBeVisible();
    await expect(
      page.locator('button[aria-label="Lex\'s Engine settings"]'),
    ).toContainText(/light/i);

    await page.locator('button[aria-label="Open settings"]').click();
    await settingsDialog.getByRole("button", { name: "Your Dictionary" }).click();
    await expect(settingsDialog).toContainText("kubernetese2e");
    await settingsDialog
      .locator('button[aria-label="Close settings"]')
      .click();

    // Verify live FastAPI /grammar/check endpoint works end-to-end
    await editor.click();
    await page.keyboard.type("An errror with They is present.");
    await page
      .locator('nav[aria-label="Tool actions"] button')
      .filter({ hasText: /^Proofread/ })
      .click();

    await expect(page.locator('[data-lex-status="issues"]')).toBeVisible();
    await expect(
      page.locator('button[aria-label="Accept replacement"]'),
    ).toHaveCount(2);
  });
});
