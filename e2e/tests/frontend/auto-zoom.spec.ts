import type { Page } from "@playwright/test";
import {
  expect,
  mockTauriIpc,
  test,
  type TauriMockController,
} from "../../fixtures/frontend";

const ZOOM_STORAGE_KEY = "lexicon:uiZoom";
const MODE_STORAGE_KEY = "lexicon:uiZoomMode";
const SET_ZOOM_CMD = "plugin:webview|set_webview_zoom";

function zoomInvocations(tauri: TauriMockController) {
  return tauri.invokes
    .filter((entry) => entry.cmd === SET_ZOOM_CMD)
    .map((entry) => (entry.args as { value?: number }).value);
}

function windowQueryCount(tauri: TauriMockController, cmd: string) {
  return tauri.invokes.filter((entry) => entry.cmd === cmd).length;
}

async function openAppWithMode(
  page: Page,
  url: string,
  mode: "auto" | "manual",
) {
  await page.addInitScript((storedMode) => {
    localStorage.setItem("lexicon:aiSetupDone", "true");
    if (localStorage.getItem("lexicon:uiZoomMode") === null) {
      localStorage.setItem("lexicon:uiZoomMode", storedMode);
    }
  }, mode);
  await page.goto(url);
  await expect(page.locator(".ProseMirror")).toBeVisible();
}

test.describe("Auto interface zoom", () => {
  test("fits on launch and only reacts to maximize and fullscreen changes", async ({
    page,
    viteServer,
  }) => {
    const tauri = await mockTauriIpc(
      page,
      {},
      { window: { width: 2048, height: 1200, scaleFactor: 2 } },
    );
    await openAppWithMode(page, viteServer.url, "auto");

    // 2048 physical px at 2x DPI is 1024 logical px, so 1280 / 1024 = 130%.
    await expect.poll(() => zoomInvocations(tauri).at(-1)).toBe(1.3);
    expect(
      await page.evaluate((key) => localStorage.getItem(key), ZOOM_STORAGE_KEY),
    ).toBeNull();

    // A plain resize would compute 200%, but the maximize/fullscreen flags did not change.
    await tauri.setWindowState({
      width: 1280,
      height: 800,
      scaleFactor: 2,
      maximized: false,
      fullscreen: false,
    });
    const stateQueriesBeforeResize = windowQueryCount(
      tauri,
      "plugin:window|is_maximized",
    );
    await tauri.emitWindowResize();
    await expect
      .poll(() => windowQueryCount(tauri, "plugin:window|is_maximized"))
      .toBeGreaterThan(stateQueriesBeforeResize);
    expect(zoomInvocations(tauri)).toEqual([1.3]);

    // Maximize to 1600 logical px: 1280 / 1600 clamps to 100%.
    await tauri.emitWindowResize({
      width: 3200,
      height: 1800,
      scaleFactor: 2,
      maximized: true,
    });
    await expect.poll(() => zoomInvocations(tauri).at(-1)).toBe(1);

    // Another plain resize while maximized must not reapply Auto.
    await tauri.setWindowState({
      width: 2048,
      height: 1200,
      scaleFactor: 2,
      maximized: true,
    });
    const queriesBeforeMaxResize = windowQueryCount(
      tauri,
      "plugin:window|is_maximized",
    );
    await tauri.emitWindowResize();
    await expect
      .poll(() => windowQueryCount(tauri, "plugin:window|is_maximized"))
      .toBeGreaterThan(queriesBeforeMaxResize);
    expect(zoomInvocations(tauri).at(-1)).toBe(1);

    // Restoring to 1024 logical px returns Auto to 130%.
    await tauri.emitWindowResize({
      width: 2048,
      height: 1200,
      scaleFactor: 2,
      maximized: false,
    });
    await expect.poll(() => zoomInvocations(tauri).at(-1)).toBe(1.3);

    // Fullscreen at 800 logical px: 1280 / 800 = 160%.
    await tauri.emitWindowResize({
      width: 800,
      height: 600,
      scaleFactor: 1,
      maximized: false,
      fullscreen: true,
    });
    await expect.poll(() => zoomInvocations(tauri).at(-1)).toBe(1.6);

    // Leaving fullscreen returns Auto to 130%.
    await tauri.emitWindowResize({
      width: 1024,
      height: 800,
      scaleFactor: 1,
      maximized: false,
      fullscreen: false,
    });
    await expect.poll(() => zoomInvocations(tauri).at(-1)).toBe(1.3);
  });

  test("manual zoom overrides Auto and stays manual across maximize and reload", async ({
    page,
    viteServer,
  }) => {
    const tauri = await mockTauriIpc(
      page,
      {},
      { window: { width: 2048, height: 1200, scaleFactor: 2 } },
    );
    await openAppWithMode(page, viteServer.url, "auto");
    await expect.poll(() => zoomInvocations(tauri).at(-1)).toBe(1.3);

    await page.keyboard.press("Control+=");
    await expect.poll(() => zoomInvocations(tauri).at(-1)).toBe(1.4);
    expect(
      await page.evaluate((key) => localStorage.getItem(key), ZOOM_STORAGE_KEY),
    ).toBe("140");
    expect(
      await page.evaluate((key) => localStorage.getItem(key), MODE_STORAGE_KEY),
    ).toBe("manual");

    const zoomCallsBeforeMaximize = zoomInvocations(tauri).length;
    const queriesBeforeMaximize = windowQueryCount(
      tauri,
      "plugin:window|is_maximized",
    );
    await tauri.emitWindowResize({
      width: 3200,
      height: 1800,
      scaleFactor: 2,
      maximized: true,
    });
    await expect
      .poll(() => windowQueryCount(tauri, "plugin:window|is_maximized"))
      .toBeGreaterThan(queriesBeforeMaximize);
    expect(zoomInvocations(tauri)).toHaveLength(zoomCallsBeforeMaximize);

    tauri.invokes.length = 0;
    await page.reload();
    await expect(page.locator(".ProseMirror")).toBeVisible();
    await expect
      .poll(() => zoomInvocations(tauri).length)
      .toBeGreaterThan(0);
    expect(zoomInvocations(tauri).every((value) => value === 1.4)).toBe(true);
    expect(
      await page.evaluate((key) => localStorage.getItem(key), MODE_STORAGE_KEY),
    ).toBe("manual");

    const zoomCallsAfterReload = zoomInvocations(tauri).length;
    const queriesBeforeFullscreen = windowQueryCount(
      tauri,
      "plugin:window|is_fullscreen",
    );
    await tauri.emitWindowResize({
      width: 800,
      height: 600,
      scaleFactor: 1,
      fullscreen: true,
    });
    await expect
      .poll(() => windowQueryCount(tauri, "plugin:window|is_fullscreen"))
      .toBeGreaterThan(queriesBeforeFullscreen);
    expect(zoomInvocations(tauri)).toHaveLength(zoomCallsAfterReload);
  });

  test("new installs start in Auto and fit the window on launch", async ({
    page,
    viteServer,
  }) => {
    const tauri = await mockTauriIpc(
      page,
      {},
      { window: { width: 2048, height: 1200, scaleFactor: 2 } },
    );
    await page.addInitScript(() => {
      localStorage.setItem("lexicon:aiSetupDone", "true");
    });
    await page.goto(viteServer.url);
    await expect(page.locator(".ProseMirror")).toBeVisible();

    // 1024 logical px on first launch -> Auto fits a 1280px workspace at 130%.
    await expect.poll(() => zoomInvocations(tauri).at(-1)).toBe(1.3);
    expect(
      await page.evaluate((key) => localStorage.getItem(key), ZOOM_STORAGE_KEY),
    ).toBeNull();

    await page.locator('button[aria-label="Open settings"]').click();
    const dialog = page.locator(
      'div[role="dialog"][aria-labelledby="settings-title"]',
    );
    await expect(dialog).toBeVisible();
    await dialog
      .getByRole("button", { name: "Appearance", exact: true })
      .click();
    const section = dialog.locator('[data-setting-key="interface-size"]');
    await expect(
      section.getByRole("button", { name: "Auto", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      section.getByRole("button", { name: "Manual", exact: true }),
    ).toHaveAttribute("aria-pressed", "false");

    tauri.invokes.length = 0;
    await page.reload();
    await expect(page.locator(".ProseMirror")).toBeVisible();
    await expect.poll(() => zoomInvocations(tauri).at(-1)).toBe(1.3);
  });

  test("existing profiles with a saved zoom start in Manual and keep it", async ({
    page,
    viteServer,
  }) => {
    const tauri = await mockTauriIpc(
      page,
      {},
      { window: { width: 1024, height: 800, scaleFactor: 1 } },
    );
    await page.addInitScript(() => {
      localStorage.setItem("lexicon:aiSetupDone", "true");
      localStorage.setItem("lexicon:uiZoom", "150");
    });
    await page.goto(viteServer.url);
    await expect(page.locator(".ProseMirror")).toBeVisible();

    await expect.poll(() => zoomInvocations(tauri).at(-1)).toBe(1.5);
    expect(zoomInvocations(tauri)).not.toContain(1.3);
    expect(
      await page.evaluate((key) => localStorage.getItem(key), ZOOM_STORAGE_KEY),
    ).toBe("150");

    await page.locator('button[aria-label="Open settings"]').click();
    const dialog = page.locator(
      'div[role="dialog"][aria-labelledby="settings-title"]',
    );
    await expect(dialog).toBeVisible();
    await dialog
      .getByRole("button", { name: "Appearance", exact: true })
      .click();
    const section = dialog.locator('[data-setting-key="interface-size"]');
    await expect(
      section.getByRole("button", { name: "Manual", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      section.getByRole("button", { name: "Auto", exact: true }),
    ).toHaveAttribute("aria-pressed", "false");
    await expect(
      section.getByRole("button", { name: "150%", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
  });

  test("Settings Auto and Manual controls fit the window and presets return to Manual", async ({
    page,
    viteServer,
  }) => {
    const tauri = await mockTauriIpc(
      page,
      {},
      { window: { width: 2048, height: 1200, scaleFactor: 2 } },
    );
    await page.addInitScript(() => {
      localStorage.setItem("lexicon:aiSetupDone", "true");
    });
    await page.goto(viteServer.url);
    await expect(page.locator(".ProseMirror")).toBeVisible();
    await expect.poll(() => zoomInvocations(tauri).at(-1)).toBe(1.3);

    await page.locator('button[aria-label="Open settings"]').click();
    const dialog = page.locator(
      'div[role="dialog"][aria-labelledby="settings-title"]',
    );
    await expect(dialog).toBeVisible();
    await dialog
      .getByRole("button", { name: "Appearance", exact: true })
      .click();

    const section = dialog.locator('[data-setting-key="interface-size"]');
    const autoButton = section.getByRole("button", {
      name: "Auto",
      exact: true,
    });
    const manualButton = section.getByRole("button", {
      name: "Manual",
      exact: true,
    });
    await expect(autoButton).toHaveAttribute("aria-pressed", "true");
    await expect(manualButton).toHaveAttribute("aria-pressed", "false");

    await manualButton.click();
    await expect(manualButton).toHaveAttribute("aria-pressed", "true");
    await expect(autoButton).toHaveAttribute("aria-pressed", "false");
    expect(
      await page.evaluate((key) => localStorage.getItem(key), ZOOM_STORAGE_KEY),
    ).toBe("130");
    expect(
      await page.evaluate((key) => localStorage.getItem(key), MODE_STORAGE_KEY),
    ).toBe("manual");

    await autoButton.click();
    await expect.poll(() => zoomInvocations(tauri).at(-1)).toBe(1.3);
    await expect(autoButton).toHaveAttribute("aria-pressed", "true");
    await expect(manualButton).toHaveAttribute("aria-pressed", "false");
    expect(
      await page.evaluate((key) => localStorage.getItem(key), MODE_STORAGE_KEY),
    ).toBe("auto");

    await section
      .getByRole("button", { name: "125%", exact: true })
      .click();
    await expect.poll(() => zoomInvocations(tauri).at(-1)).toBe(1.25);
    await expect(manualButton).toHaveAttribute("aria-pressed", "true");
    await expect(autoButton).toHaveAttribute("aria-pressed", "false");
    expect(
      await page.evaluate((key) => localStorage.getItem(key), ZOOM_STORAGE_KEY),
    ).toBe("125");
    expect(
      await page.evaluate((key) => localStorage.getItem(key), MODE_STORAGE_KEY),
    ).toBe("manual");

    await autoButton.click();
    await expect.poll(() => zoomInvocations(tauri).at(-1)).toBe(1.3);
    await expect(autoButton).toHaveAttribute("aria-pressed", "true");
    expect(
      await page.evaluate((key) => localStorage.getItem(key), MODE_STORAGE_KEY),
    ).toBe("auto");
  });
});
