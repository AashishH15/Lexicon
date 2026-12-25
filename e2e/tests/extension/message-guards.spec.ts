import type { Page } from "@playwright/test";
import { expect, test } from "../../fixtures/extension";

/** Send a runtime message from the real content-script world of the page. */
async function sendFromContentScript(
  page: Page,
  extensionId: string,
  message: Record<string, unknown>,
): Promise<unknown> {
  const cdp = await page.context().newCDPSession(page);
  try {
    const contextIds: number[] = [];
    cdp.on("Runtime.executionContextCreated", ({ context }) => {
      if (context.origin === `chrome-extension://${extensionId}`) {
        contextIds.push(context.id);
      }
    });
    await cdp.send("Runtime.enable");
    await expect.poll(() => contextIds.length).toBeGreaterThan(0);
    const { result, exceptionDetails } = await cdp.send("Runtime.evaluate", {
      contextId: contextIds[0],
      expression: `chrome.runtime.sendMessage(${JSON.stringify(message)})`,
      awaitPromise: true,
      returnByValue: true,
    });
    expect(exceptionDetails).toBeUndefined();
    return result.value;
  } finally {
    await cdp.detach().catch(() => {});
  }
}

test.describe("Extension message sender checks", () => {
  test("rejects settings changes from a content script and accepts them from the popup", async ({
    extensionContext,
    extensionBackend,
    extensionId,
    fixtureServer,
    openPopupForUrl,
  }) => {
    void extensionBackend;
    const targetUrl = `${fixtureServer.url}/field-page.html`;
    const page = await extensionContext.newPage();
    await page.goto(targetUrl);

    // A successful content-script message proves the test uses the right world.
    expect(
      await sendFromContentScript(page, extensionId, {
        type: "lexicon:get-settings",
      }),
    ).toMatchObject({ paused: false, siteDisabled: false });

    const forbidden = { ok: false, error: "forbidden" };
    expect(
      await sendFromContentScript(page, extensionId, {
        type: "lexicon:set-paused",
        paused: true,
      }),
    ).toEqual(forbidden);
    expect(
      await sendFromContentScript(page, extensionId, {
        type: "lexicon:set-site-disabled",
        site: "127.0.0.1",
        disabled: true,
      }),
    ).toEqual(forbidden);

    const popup = await openPopupForUrl(targetUrl);
    const pauseBox = popup.locator("#pause-proofreading");
    await expect(pauseBox).toBeEnabled();
    await expect(pauseBox).not.toBeChecked();
    await expect(popup.locator("#disable-site")).not.toBeChecked();

    await pauseBox.check();
    await expect
      .poll(() =>
        sendFromContentScript(page, extensionId, {
          type: "lexicon:get-settings",
        }),
      )
      .toMatchObject({ paused: true });
  });
});
