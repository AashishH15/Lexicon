import type { Locator, Page } from "@playwright/test";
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

function interfaceSection(dialog: Locator) {
  return dialog.locator('[data-setting-key="interface-size"]');
}

function interfaceSlider(dialog: Locator) {
  return interfaceSection(dialog).getByRole("slider", {
    name: "Interface size",
  });
}

function interfaceReadout(dialog: Locator) {
  return interfaceSection(dialog).getByTestId("interface-size-readout");
}

function interfaceStop(dialog: Locator, percent: number) {
  return interfaceSection(dialog).getByRole("button", {
    name: `${percent}%`,
    exact: true,
  });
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
      { window: { width: 5120, height: 2736, scaleFactor: 2 } },
    );
    await openAppWithMode(page, viteServer.url, "auto");

    // 5120×2736 physical px at 2x DPI is 2560×1368 logical, so Auto fits 130%.
    await expect.poll(() => zoomInvocations(tauri).at(-1)).toBe(1.3);
    expect(
      await page.evaluate((key) => localStorage.getItem(key), ZOOM_STORAGE_KEY),
    ).toBeNull();

    // A plain resize to 3840×2100 logical would compute 200%, but the flags did not change.
    await tauri.setWindowState({
      width: 7680,
      height: 4200,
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

    // Maximize at 3840×2100 logical: Auto caps at 200%.
    await tauri.emitWindowResize({
      width: 7680,
      height: 4200,
      scaleFactor: 2,
      maximized: true,
    });
    await expect.poll(() => zoomInvocations(tauri).at(-1)).toBe(2);

    // A plain resize to 2560×700 logical while maximized must not apply the height guard.
    await tauri.setWindowState({
      width: 5120,
      height: 1400,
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
    expect(zoomInvocations(tauri)).toEqual([1.3, 2]);

    // Restoring to 1920×1008 logical returns Auto to 100%.
    await tauri.emitWindowResize({
      width: 1920,
      height: 1008,
      scaleFactor: 1,
      maximized: false,
    });
    await expect.poll(() => zoomInvocations(tauri).at(-1)).toBe(1);

    // Fullscreen at 2560×1368 logical returns Auto to 130%.
    await tauri.emitWindowResize({
      width: 2560,
      height: 1368,
      scaleFactor: 1,
      maximized: false,
      fullscreen: true,
    });
    await expect.poll(() => zoomInvocations(tauri).at(-1)).toBe(1.3);

    // Leaving fullscreen at 1280×648 logical floors at 100%.
    await tauri.emitWindowResize({
      width: 1280,
      height: 648,
      scaleFactor: 1,
      maximized: false,
      fullscreen: false,
    });
    await expect.poll(() => zoomInvocations(tauri).at(-1)).toBe(1);
    expect(zoomInvocations(tauri)).toEqual([1.3, 2, 1, 1.3, 1]);
  });

  test("manual zoom overrides Auto and stays manual across maximize and reload", async ({
    page,
    viteServer,
  }) => {
    const tauri = await mockTauriIpc(
      page,
      {},
      { window: { width: 5120, height: 2736, scaleFactor: 2 } },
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
      width: 7680,
      height: 4200,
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
      width: 1280,
      height: 648,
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
      { window: { width: 5120, height: 2736, scaleFactor: 2 } },
    );
    await page.addInitScript(() => {
      localStorage.setItem("lexicon:aiSetupDone", "true");
    });
    await page.goto(viteServer.url);
    await expect(page.locator(".ProseMirror")).toBeVisible();

    // 2560×1368 logical on first launch fits a 1920×1000 workspace at 130%.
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
    const section = interfaceSection(dialog);
    await expect(
      section.getByRole("button", { name: "Auto", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      section.getByRole("button", { name: "Manual", exact: true }),
    ).toHaveAttribute("aria-pressed", "false");
    await expect(
      section.getByText(
        "Scales automatically on launch, maximize, and fullscreen.",
      ),
    ).toBeVisible();
    await expect(interfaceReadout(dialog)).toHaveText("130%");
    await expect(interfaceSlider(dialog)).toHaveValue("130");
    await expect(interfaceSlider(dialog)).toHaveAttribute(
      "aria-valuetext",
      "130%",
    );
    for (const stop of [50, 100, 150, 200, 250, 300]) {
      await expect(interfaceStop(dialog, stop)).toHaveAttribute(
        "aria-pressed",
        "false",
      );
    }

    tauri.invokes.length = 0;
    await page.reload();
    await expect(page.locator(".ProseMirror")).toBeVisible();
    await expect.poll(() => zoomInvocations(tauri).at(-1)).toBe(1.3);
  });

  test("keeps a 1200px default window at 100% in Auto with panels open", async ({
    page,
    viteServer,
  }) => {
    await page.setViewportSize({ width: 1200, height: 900 });
    const tauri = await mockTauriIpc(
      page,
      {},
      { window: { width: 1200, height: 800, scaleFactor: 1 } },
    );
    await page.addInitScript(() => {
      localStorage.setItem("lexicon:aiSetupDone", "true");
    });
    await page.goto(viteServer.url);
    await expect(page.locator(".ProseMirror")).toBeVisible();

    await expect.poll(() => zoomInvocations(tauri).at(-1)).toBe(1);
    expect(zoomInvocations(tauri)).not.toContain(1.1);
    await expect(
      page.getByRole("button", { name: "Show left panel" }),
    ).toHaveAttribute("tabindex", "-1");
    await expect(
      page.getByRole("button", { name: "Show right panel" }),
    ).toHaveAttribute("tabindex", "-1");

    await page.locator('button[aria-label="Open settings"]').click();
    const dialog = page.locator(
      'div[role="dialog"][aria-labelledby="settings-title"]',
    );
    await expect(dialog).toBeVisible();
    await dialog
      .getByRole("button", { name: "Appearance", exact: true })
      .click();
    const section = interfaceSection(dialog);
    await expect(
      section.getByRole("button", { name: "Auto", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(interfaceReadout(dialog)).toHaveText("100%");
    await expect(interfaceSlider(dialog)).toHaveValue("100");
    await expect(interfaceSlider(dialog)).toHaveAttribute(
      "aria-valuetext",
      "100%",
    );
    await expect(interfaceStop(dialog, 100)).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  test("existing profiles with a saved zoom start in Manual and keep it", async ({
    page,
    viteServer,
  }) => {
    const tauri = await mockTauriIpc(
      page,
      {},
      { window: { width: 1920, height: 1008, scaleFactor: 1 } },
    );
    await page.addInitScript(() => {
      localStorage.setItem("lexicon:aiSetupDone", "true");
      localStorage.setItem("lexicon:uiZoom", "150");
    });
    await page.goto(viteServer.url);
    await expect(page.locator(".ProseMirror")).toBeVisible();

    await expect.poll(() => zoomInvocations(tauri).at(-1)).toBe(1.5);
    expect(zoomInvocations(tauri)).not.toContain(1);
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
    const section = interfaceSection(dialog);
    await expect(
      section.getByRole("button", { name: "Manual", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      section.getByRole("button", { name: "Auto", exact: true }),
    ).toHaveAttribute("aria-pressed", "false");
    await expect(interfaceReadout(dialog)).toHaveText("150%");
    await expect(interfaceSlider(dialog)).toHaveValue("150");
    await expect(interfaceSlider(dialog)).toHaveAttribute(
      "aria-valuetext",
      "150%",
    );
    await expect(interfaceStop(dialog, 150)).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  test("Settings Auto and Manual controls reflect non-stop Auto zoom and stops return to Manual", async ({
    page,
    viteServer,
  }) => {
    const tauri = await mockTauriIpc(
      page,
      {},
      { window: { width: 5120, height: 2736, scaleFactor: 2 } },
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

    const section = interfaceSection(dialog);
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
    await expect(interfaceReadout(dialog)).toHaveText("130%");
    await expect(interfaceSlider(dialog)).toHaveValue("130");
    await expect(interfaceSlider(dialog)).toHaveAttribute(
      "aria-valuetext",
      "130%",
    );
    for (const stop of [50, 100, 150, 200, 250, 300]) {
      await expect(interfaceStop(dialog, stop)).toHaveAttribute(
        "aria-pressed",
        "false",
      );
    }

    await manualButton.click();
    await expect(manualButton).toHaveAttribute("aria-pressed", "true");
    await expect(autoButton).toHaveAttribute("aria-pressed", "false");
    await expect(interfaceReadout(dialog)).toHaveText("130%");
    await expect(interfaceSlider(dialog)).toHaveValue("130");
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
    await expect(interfaceReadout(dialog)).toHaveText("130%");
    await expect(interfaceSlider(dialog)).toHaveValue("130");
    expect(
      await page.evaluate((key) => localStorage.getItem(key), MODE_STORAGE_KEY),
    ).toBe("auto");

    const zoomCallsBeforeStop = zoomInvocations(tauri).length;
    await interfaceStop(dialog, 150).click();
    await expect.poll(() => zoomInvocations(tauri).at(-1)).toBe(1.5);
    expect(zoomInvocations(tauri)).toHaveLength(zoomCallsBeforeStop + 1);
    await expect(manualButton).toHaveAttribute("aria-pressed", "true");
    await expect(autoButton).toHaveAttribute("aria-pressed", "false");
    await expect(interfaceReadout(dialog)).toHaveText("150%");
    await expect(interfaceSlider(dialog)).toHaveValue("150");
    await expect(interfaceStop(dialog, 150)).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(
      await page.evaluate((key) => localStorage.getItem(key), ZOOM_STORAGE_KEY),
    ).toBe("150");
    expect(
      await page.evaluate((key) => localStorage.getItem(key), MODE_STORAGE_KEY),
    ).toBe("manual");

    await autoButton.click();
    await expect.poll(() => zoomInvocations(tauri).at(-1)).toBe(1.3);
    await expect(autoButton).toHaveAttribute("aria-pressed", "true");
    await expect(interfaceReadout(dialog)).toHaveText("130%");
    await expect(interfaceSlider(dialog)).toHaveValue("130");
    expect(
      await page.evaluate((key) => localStorage.getItem(key), MODE_STORAGE_KEY),
    ).toBe("auto");

    await tauri.emitWindowResize({
      width: 7680,
      height: 4200,
      scaleFactor: 2,
      maximized: true,
    });
    await expect.poll(() => zoomInvocations(tauri).at(-1)).toBe(2);
    await expect(interfaceReadout(dialog)).toHaveText("200%");
    await expect(interfaceSlider(dialog)).toHaveValue("200");
    await expect(interfaceSlider(dialog)).toHaveAttribute(
      "aria-valuetext",
      "200%",
    );
    await expect(interfaceStop(dialog, 200)).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(interfaceStop(dialog, 150)).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  test("previews a slider drag from Auto 130% without zooming until release", async ({
    page,
    viteServer,
  }) => {
    const tauri = await mockTauriIpc(
      page,
      {},
      { window: { width: 5120, height: 2736, scaleFactor: 2 } },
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
    await expect(interfaceReadout(dialog)).toHaveText("130%");
    const slider = interfaceSlider(dialog);
    await expect(slider).toHaveValue("130");

    const box = await slider.boundingBox();
    expect(box).not.toBeNull();
    if (!box) throw new Error("Interface size slider has no bounding box.");
    const y = box.y + box.height / 2;
    const startX = box.x + 8 + (box.width - 16) * ((130 - 50) / 250);
    const callsBeforeDrag = zoomInvocations(tauri).length;

    await page.mouse.move(startX, y);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width + 40, y, { steps: 6 });

    await expect(interfaceReadout(dialog)).toHaveText("300%");
    await expect(slider).toHaveValue("300");
    await expect(slider).toHaveAttribute("aria-valuetext", "300%");
    expect(zoomInvocations(tauri)).toHaveLength(callsBeforeDrag);
    expect(
      await page.evaluate((key) => localStorage.getItem(key), ZOOM_STORAGE_KEY),
    ).toBeNull();
    await expect(
      interfaceSection(dialog).getByRole("button", {
        name: "Auto",
        exact: true,
      }),
    ).toHaveAttribute("aria-pressed", "true");

    await page.mouse.up();
    await expect.poll(() => zoomInvocations(tauri).at(-1)).toBe(3);
    expect(zoomInvocations(tauri)).toHaveLength(callsBeforeDrag + 1);
    await expect(interfaceReadout(dialog)).toHaveText("300%");
    await expect(interfaceSlider(dialog)).toHaveValue("300");
    await expect(interfaceStop(dialog, 300)).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(
      interfaceSection(dialog).getByRole("button", {
        name: "Manual",
        exact: true,
      }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      await page.evaluate((key) => localStorage.getItem(key), ZOOM_STORAGE_KEY),
    ).toBe("300");
    expect(
      await page.evaluate((key) => localStorage.getItem(key), MODE_STORAGE_KEY),
    ).toBe("manual");
  });

  test("keeps Reset to Default disabled on an untouched fitted Auto profile", async ({
    page,
    viteServer,
  }) => {
    const tauri = await mockTauriIpc(
      page,
      {},
      { window: { width: 5120, height: 2736, scaleFactor: 2 } },
    );
    await page.addInitScript(() => {
      localStorage.setItem("lexicon:aiSetupDone", "true");
    });
    await page.goto(viteServer.url);
    await expect(page.locator(".ProseMirror")).toBeVisible();

    // 2560×1368 logical in Auto fits at 130%, not the 100% manual preset.
    await expect.poll(() => zoomInvocations(tauri).at(-1)).toBe(1.3);

    await page.locator('button[aria-label="Open settings"]').click();
    const dialog = page.locator(
      'div[role="dialog"][aria-labelledby="settings-title"]',
    );
    await expect(dialog).toBeVisible();
    await dialog
      .getByRole("button", { name: "Appearance", exact: true })
      .click();

    const section = interfaceSection(dialog);
    const autoButton = section.getByRole("button", {
      name: "Auto",
      exact: true,
    });
    const manualButton = section.getByRole("button", {
      name: "Manual",
      exact: true,
    });
    const resetButton = dialog.locator(
      '[data-setting-key="reset-defaults"] button',
    );
    await expect(autoButton).toHaveAttribute("aria-pressed", "true");
    await expect(interfaceReadout(dialog)).toHaveText("130%");
    await expect(interfaceSlider(dialog)).toHaveValue("130");
    await expect(resetButton).toBeDisabled();

    await manualButton.click();
    await expect(manualButton).toHaveAttribute("aria-pressed", "true");
    await expect(resetButton).toBeEnabled();
    await expect(interfaceReadout(dialog)).toHaveText("130%");
    await expect(interfaceSlider(dialog)).toHaveValue("130");
    expect(
      await page.evaluate((key) => localStorage.getItem(key), ZOOM_STORAGE_KEY),
    ).toBe("130");

    const zoomCallsBeforeReset = zoomInvocations(tauri).length;
    await resetButton.click();
    await expect(autoButton).toHaveAttribute("aria-pressed", "true");
    await expect(resetButton).toBeDisabled();
    await expect(interfaceReadout(dialog)).toHaveText("130%");
    await expect(interfaceSlider(dialog)).toHaveValue("130");
    await expect(interfaceSlider(dialog)).toHaveAttribute(
      "aria-valuetext",
      "130%",
    );
    await expect
      .poll(() => zoomInvocations(tauri).length)
      .toBeGreaterThan(zoomCallsBeforeReset);
    expect(zoomInvocations(tauri).at(-1)).toBe(1.3);
    expect(
      await page.evaluate((key) => localStorage.getItem(key), ZOOM_STORAGE_KEY),
    ).toBeNull();
    expect(
      await page.evaluate((key) => localStorage.getItem(key), MODE_STORAGE_KEY),
    ).toBe("auto");
  });

  test("caps an 8K window at 200% in Auto", async ({ page, viteServer }) => {
    const tauri = await mockTauriIpc(
      page,
      {},
      { window: { width: 7680, height: 4248, scaleFactor: 1 } },
    );
    await page.addInitScript(() => {
      localStorage.setItem("lexicon:aiSetupDone", "true");
    });
    await page.goto(viteServer.url);
    await expect(page.locator(".ProseMirror")).toBeVisible();

    await expect.poll(() => zoomInvocations(tauri).at(-1)).toBe(2);
    expect(zoomInvocations(tauri)).toEqual([2]);
    expect(
      await page.evaluate((key) => localStorage.getItem(key), ZOOM_STORAGE_KEY),
    ).toBeNull();
  });

  test("keeps a short wide window at 100% in Auto", async ({
    page,
    viteServer,
  }) => {
    const tauri = await mockTauriIpc(
      page,
      {},
      { window: { width: 2560, height: 700, scaleFactor: 1 } },
    );
    await page.addInitScript(() => {
      localStorage.setItem("lexicon:aiSetupDone", "true");
    });
    await page.goto(viteServer.url);
    await expect(page.locator(".ProseMirror")).toBeVisible();

    // Width alone would fit 130%, but the 700px height guards against shrinking.
    await expect.poll(() => zoomInvocations(tauri).at(-1)).toBe(1);
    expect(zoomInvocations(tauri)).toEqual([1]);
    expect(
      await page.evaluate((key) => localStorage.getItem(key), ZOOM_STORAGE_KEY),
    ).toBeNull();
  });
});
