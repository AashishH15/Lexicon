import type { Locator, Page } from "@playwright/test";
import {
  expect,
  mockTauriIpc,
  test,
  type TauriMockController,
} from "../../fixtures/frontend";

const ZOOM_STORAGE_KEY = "lexicon:uiZoom";
const MODE_STORAGE_KEY = "lexicon:uiZoomMode";
const FONT_SIZE_STORAGE_KEY = "lexicon:fontSize";
const SET_ZOOM_CMD = "plugin:webview|set_webview_zoom";

function zoomInvocations(tauri: TauriMockController) {
  return tauri.invokes
    .filter((entry) => entry.cmd === SET_ZOOM_CMD)
    .map((entry) => (entry.args as { value?: number }).value);
}

async function openApp(page: Page, url: string) {
  const tauri = await mockTauriIpc(page);
  await page.addInitScript(() => {
    localStorage.setItem("lexicon:aiSetupDone", "true");
  });
  await page.goto(url);
  await expect(page.locator(".ProseMirror")).toBeVisible();
  return tauri;
}

async function openSettingsAppearance(page: Page) {
  await page.locator('button[aria-label="Open settings"]').click();
  const dialog = page.locator(
    'div[role="dialog"][aria-labelledby="settings-title"]',
  );
  await expect(dialog).toBeVisible();
  await dialog
    .getByRole("button", { name: "Appearance", exact: true })
    .click();
  return dialog;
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

test.describe("Appearance interface size", () => {
  test("centers major stops under their slider thumb positions", async ({
    page,
    viteServer,
  }) => {
    await openApp(page, viteServer.url);
    const dialog = await openSettingsAppearance(page);
    const sliderBox = await interfaceSlider(dialog).boundingBox();
    expect(sliderBox).not.toBeNull();
    if (!sliderBox) throw new Error("Interface size slider has no bounding box.");

    for (const stop of [50, 100, 150, 200, 250, 300]) {
      const stopBox = await interfaceStop(dialog, stop).boundingBox();
      expect(stopBox).not.toBeNull();
      if (!stopBox) throw new Error(`${stop}% stop has no bounding box.`);
      const fraction = (stop - 50) / 250;
      const expectedCenterX =
        sliderBox.x + 8 + (sliderBox.width - 16) * fraction;
      const actualCenterX = stopBox.x + stopBox.width / 2;
      expect(Math.abs(actualCenterX - expectedCenterX)).toBeLessThanOrEqual(
        1.5,
      );
    }

    const readoutBox = await interfaceReadout(dialog).boundingBox();
    const lastStopBox = await interfaceStop(dialog, 300).boundingBox();
    expect(readoutBox).not.toBeNull();
    expect(lastStopBox).not.toBeNull();
    if (!readoutBox || !lastStopBox) {
      throw new Error("Readout or 300% stop has no bounding box.");
    }
    expect(lastStopBox.x + lastStopBox.width).toBeLessThanOrEqual(readoutBox.x);
  });

  test("applies and restores major stops without changing editor font size", async ({
    page,
    viteServer,
  }) => {
    const tauri = await openApp(page, viteServer.url);
    await expect.poll(() => zoomInvocations(tauri).at(-1)).toBe(1);

    let dialog = await openSettingsAppearance(page);
    const slider = interfaceSlider(dialog);
    await expect(slider).toHaveValue("100");
    await expect(slider).toHaveAttribute("min", "50");
    await expect(slider).toHaveAttribute("max", "300");
    await expect(slider).toHaveAttribute("step", "10");
    await expect(slider).toHaveAttribute("aria-label", "Interface size");
    await expect(slider).toHaveAttribute("aria-valuetext", "100%");
    await expect(interfaceReadout(dialog)).toHaveText("100%");

    for (const [stop, pressed] of [
      [50, "false"],
      [100, "true"],
      [150, "false"],
      [200, "false"],
      [250, "false"],
      [300, "false"],
    ] as const) {
      await expect(interfaceStop(dialog, stop)).toHaveAttribute(
        "aria-pressed",
        pressed,
      );
    }

    await dialog.getByRole("button", { name: "18px", exact: true }).click();
    expect(
      await page.evaluate((key) => localStorage.getItem(key), FONT_SIZE_STORAGE_KEY),
    ).toBe("18");
    await expect(page.locator(".ProseMirror")).toHaveCSS("font-size", "18px");

    const zoomCallsBeforeStop = zoomInvocations(tauri).length;
    await interfaceStop(dialog, 150).click();

    await expect.poll(() => zoomInvocations(tauri).at(-1)).toBe(1.5);
    expect(zoomInvocations(tauri)).toHaveLength(zoomCallsBeforeStop + 1);
    await expect(interfaceReadout(dialog)).toHaveText("150%");
    await expect(slider).toHaveValue("150");
    await expect(slider).toHaveAttribute("aria-valuetext", "150%");
    await expect(interfaceStop(dialog, 150)).toHaveAttribute(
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
    ).toBe("150");
    expect(
      await page.evaluate((key) => localStorage.getItem(key), MODE_STORAGE_KEY),
    ).toBe("manual");
    expect(
      await page.evaluate((key) => localStorage.getItem(key), FONT_SIZE_STORAGE_KEY),
    ).toBe("18");
    await expect(page.locator(".ProseMirror")).toHaveCSS("font-size", "18px");

    await page.locator('button[aria-label="Close settings"]').click();
    tauri.invokes.length = 0;
    await page.reload();
    await expect(page.locator(".ProseMirror")).toBeVisible();
    await expect
      .poll(() => zoomInvocations(tauri))
      .toContain(1.5);

    dialog = await openSettingsAppearance(page);
    await expect(interfaceReadout(dialog)).toHaveText("150%");
    await expect(interfaceSlider(dialog)).toHaveValue("150");
    await expect(interfaceStop(dialog, 150)).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(
      interfaceSection(dialog).getByRole("button", {
        name: "Manual",
        exact: true,
      }),
    ).toHaveAttribute("aria-pressed", "true");
  });

  test("previews slider drags without zooming until release outside the track", async ({
    page,
    viteServer,
  }) => {
    const tauri = await openApp(page, viteServer.url);
    await expect.poll(() => zoomInvocations(tauri).at(-1)).toBe(1);

    const dialog = await openSettingsAppearance(page);
    const slider = interfaceSlider(dialog);
    await expect(slider).toHaveValue("100");
    const box = await slider.boundingBox();
    expect(box).not.toBeNull();
    if (!box) throw new Error("Interface size slider has no bounding box.");

    const y = box.y + box.height / 2;
    const startX = box.x + 8 + (box.width - 16) * ((100 - 50) / 250);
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

  test("commits keyboard steps immediately from Auto", async ({
    page,
    viteServer,
  }) => {
    const tauri = await openApp(page, viteServer.url);
    await expect.poll(() => zoomInvocations(tauri).at(-1)).toBe(1);

    const dialog = await openSettingsAppearance(page);
    const slider = interfaceSlider(dialog);
    await slider.focus();

    for (const [key, zoom, label] of [
      ["ArrowRight", 1.1, "110%"],
      ["ArrowLeft", 1, "100%"],
      ["PageUp", 1.5, "150%"],
      ["PageDown", 1, "100%"],
      ["End", 3, "300%"],
      ["Home", 0.5, "50%"],
    ] as const) {
      const callsBefore = zoomInvocations(tauri).length;
      await page.keyboard.press(key);
      await expect.poll(() => zoomInvocations(tauri).at(-1)).toBe(zoom);
      expect(zoomInvocations(tauri)).toHaveLength(callsBefore + 1);
      await expect(interfaceReadout(dialog)).toHaveText(label);
      await expect(slider).toHaveValue(label.replace("%", ""));
      await expect(slider).toHaveAttribute("aria-valuetext", label);
    }

    await expect(
      interfaceSection(dialog).getByRole("button", {
        name: "Manual",
        exact: true,
      }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      await page.evaluate((key) => localStorage.getItem(key), MODE_STORAGE_KEY),
    ).toBe("manual");
    expect(
      await page.evaluate((key) => localStorage.getItem(key), ZOOM_STORAGE_KEY),
    ).toBe("50");
  });

  test("keeps the slider and readout in sync with manual zoom shortcuts", async ({
    page,
    viteServer,
  }) => {
    const tauri = await openApp(page, viteServer.url);
    const dialog = await openSettingsAppearance(page);
    await expect(interfaceReadout(dialog)).toHaveText("100%");

    await page.keyboard.press("Control+=");
    await expect.poll(() => zoomInvocations(tauri).at(-1)).toBe(1.1);
    await expect(interfaceReadout(dialog)).toHaveText("110%");
    await expect(interfaceSlider(dialog)).toHaveValue("110");
    await expect(interfaceSlider(dialog)).toHaveAttribute(
      "aria-valuetext",
      "110%",
    );
    await expect(interfaceStop(dialog, 100)).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    await expect(interfaceStop(dialog, 150)).toHaveAttribute(
      "aria-pressed",
      "false",
    );

    await interfaceStop(dialog, 150).click();
    await expect.poll(() => zoomInvocations(tauri).at(-1)).toBe(1.5);
    await expect(interfaceReadout(dialog)).toHaveText("150%");
    await expect(interfaceSlider(dialog)).toHaveValue("150");
    await expect(interfaceStop(dialog, 150)).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    await page.keyboard.press("Control+-");
    await expect.poll(() => zoomInvocations(tauri).at(-1)).toBe(1.4);
    await expect(interfaceReadout(dialog)).toHaveText("140%");
    await expect(interfaceSlider(dialog)).toHaveValue("140");
    await expect(interfaceSlider(dialog)).toHaveAttribute(
      "aria-valuetext",
      "140%",
    );
    await expect(interfaceStop(dialog, 150)).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(
      await page.evaluate((key) => localStorage.getItem(key), ZOOM_STORAGE_KEY),
    ).toBe("140");
    expect(
      await page.evaluate((key) => localStorage.getItem(key), MODE_STORAGE_KEY),
    ).toBe("manual");
  });
});
