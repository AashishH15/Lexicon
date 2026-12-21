import { expect, mockTauriIpc, test } from "../../fixtures/frontend";

const ZOOM_STORAGE_KEY = "lexicon:uiZoom";
const SET_ZOOM_CMD = "plugin:webview|set_webview_zoom";

type ZoomInvoke = { cmd: string; args: unknown };

function zoomInvocations(invokes: ZoomInvoke[]) {
  return invokes
    .filter((entry) => entry.cmd === SET_ZOOM_CMD)
    .map((entry) => (entry.args as { value?: number }).value);
}

test.describe("UI zoom persistence", () => {
  test("persists shortcut zoom across restart and restores it to the webview", async ({
    page,
    viteServer,
  }) => {
    const tauri = await mockTauriIpc(page);
    await page.addInitScript(() => {
      localStorage.setItem("lexicon:aiSetupDone", "true");
    });

    await page.goto(viteServer.url);
    await expect(page.locator(".ProseMirror")).toBeVisible();
    await expect
      .poll(() => zoomInvocations(tauri.invokes))
      .toContain(1);

    await page.keyboard.press("Control+=");
    await expect
      .poll(() => zoomInvocations(tauri.invokes).at(-1))
      .toBe(1.1);
    expect(await page.evaluate((key) => localStorage.getItem(key), ZOOM_STORAGE_KEY)).toBe(
      "110",
    );

    // Zoom shortcuts remain active while the Settings modal is open.
    await page.locator('button[aria-label="Open settings"]').click();
    await expect(
      page.locator('div[role="dialog"][aria-labelledby="settings-title"]'),
    ).toBeVisible();
    await page.keyboard.press("Control+=");
    await expect
      .poll(() => zoomInvocations(tauri.invokes).at(-1))
      .toBe(1.2);
    expect(await page.evaluate((key) => localStorage.getItem(key), ZOOM_STORAGE_KEY)).toBe(
      "120",
    );

    tauri.invokes.length = 0;
    await page.reload();
    await expect(page.locator(".ProseMirror")).toBeVisible();
    await expect
      .poll(() => zoomInvocations(tauri.invokes))
      .toContain(1.2);

    await page.keyboard.press("Control+0");
    await expect
      .poll(() => zoomInvocations(tauri.invokes).at(-1))
      .toBe(1);
    expect(await page.evaluate((key) => localStorage.getItem(key), ZOOM_STORAGE_KEY)).toBe(
      "100",
    );
  });

  test("leaves browser zoom alone outside Tauri", async ({ page, viteServer }) => {
    await page.addInitScript(() => {
      localStorage.setItem("lexicon:aiSetupDone", "true");
    });
    await page.goto(viteServer.url);
    await expect(page.locator(".ProseMirror")).toBeVisible();

    const prevented = await page.evaluate(() => {
      const event = new KeyboardEvent("keydown", {
        key: "=",
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    });

    expect(prevented).toBe(false);
    expect(
      await page.evaluate((key) => localStorage.getItem(key), ZOOM_STORAGE_KEY),
    ).toBeNull();
  });
});
