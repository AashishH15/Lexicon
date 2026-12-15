import { mergeTests } from "@playwright/test";
import { expect, test as extensionTest } from "../../fixtures/extension";
import { test as fullstackTest } from "../../fixtures/fullstack";

const test = mergeTests(extensionTest, fullstackTest);

// Chrome derives this ID from the `key` field in extension/chrome/manifest.json.
// backend/main.py pins the same origin, so a mismatch blocks the handshake.
const PINNED_EXTENSION_ID = "egcfmlgpcidpanppnampkkdknogccpjg";

// Lives under fullstack/ so --project=extension stays Chromium/Node-only.
// This spec needs the real FastAPI mock (Python) plus the extension context.
test.describe("Extension against the real backend auth and CORS stack", () => {
  test("handshakes, sends a bearer token, and renders squiggles from real /grammar/check", async ({
    extensionContext,
    extensionId,
    fixtureServer,
    fullstackEnv,
  }) => {
    expect(extensionId).toBe(PINNED_EXTENSION_ID);

    // The extension only probes ports 18000 and 8000. Forward those calls to the
    // real backend on its random port. The original headers stay, so the backend
    // sees the real chrome-extension:// Origin and the real Authorization value.
    const forwarded: Array<{ path: string; authorization: boolean }> = [];
    await extensionContext.route(
      (url) =>
        url.hostname === "127.0.0.1" && (url.port === "18000" || url.port === "8000"),
      async (route) => {
        const req = route.request();
        const url = new URL(req.url());
        if (url.port === "8000") {
          await route.abort("connectionrefused");
          return;
        }
        const headers = await req.allHeaders();
        delete headers["host"];
        delete headers["content-length"];
        forwarded.push({
          path: url.pathname,
          authorization: Boolean(headers["authorization"]),
        });
        const response = await route.fetch({
          url: `${fullstackEnv.backendUrl}${url.pathname}${url.search}`,
          headers,
        });
        await route.fulfill({ response });
      },
    );

    const page = await extensionContext.newPage();
    await page.goto(`${fixtureServer.url}/field-page.html`);
    await page.locator("#notes").click();
    await page.keyboard.type("An errror in notes");

    // A squiggle only appears when the handshake, token, and CORS checks all pass.
    await expect(
      page.locator("#lexicon-squiggle-layer .lexicon-squiggle").first(),
    ).toBeVisible();

    expect(forwarded.some((r) => r.path === "/auth/handshake")).toBe(true);
    expect(
      forwarded.some((r) => r.path === "/grammar/check" && r.authorization),
    ).toBe(true);
  });
});
