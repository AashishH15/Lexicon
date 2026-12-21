import type { Page } from "@playwright/test";
import {
  expect,
  mockTauriIpc,
  test,
  type TauriMockController,
} from "../../fixtures/frontend";

const ZOOM_STORAGE_KEY = "lexicon:uiZoom";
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

function interfaceButton(dialog: ReturnType<Page["locator"]>, percent: number) {
  return dialog
    .locator('[data-setting-key="interface-size"]')
    .getByRole("button", { name: `${percent}%`, exact: true });
}

test.describe("Appearance interface size", () => {
  test("applies and restores presets without changing editor font size", async ({
    page,
    viteServer,
  }) => {
    const tauri = await openApp(page, viteServer.url);
    await expect.poll(() => zoomInvocations(tauri).at(-1)).toBe(1);

    let dialog = await openSettingsAppearance(page);
    await interfaceButton(dialog, 100).waitFor();
    await expect(interfaceButton(dialog, 100)).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(interfaceButton(dialog, 110)).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    await expect(interfaceButton(dialog, 125)).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    await expect(interfaceButton(dialog, 150)).toHaveAttribute(
      "aria-pressed",
      "false",
    );

    await dialog.getByRole("button", { name: "General", exact: true }).click();
    await dialog.getByRole("button", { name: "18px", exact: true }).click();
    expect(
      await page.evaluate((key) => localStorage.getItem(key), FONT_SIZE_STORAGE_KEY),
    ).toBe("18");
    await expect(page.locator(".ProseMirror")).toHaveCSS("font-size", "18px");

    await dialog
      .getByRole("button", { name: "Appearance", exact: true })
      .click();
    await interfaceButton(dialog, 125).click();

    await expect
      .poll(() => zoomInvocations(tauri).at(-1))
      .toBe(1.25);
    expect(
      await page.evaluate((key) => localStorage.getItem(key), ZOOM_STORAGE_KEY),
    ).toBe("125");
    expect(
      await page.evaluate((key) => localStorage.getItem(key), FONT_SIZE_STORAGE_KEY),
    ).toBe("18");
    await expect(page.locator(".ProseMirror")).toHaveCSS("font-size", "18px");
    await expect(interfaceButton(dialog, 125)).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    await page.locator('button[aria-label="Close settings"]').click();
    tauri.invokes.length = 0;
    await page.reload();
    await expect(page.locator(".ProseMirror")).toBeVisible();
    await expect
      .poll(() => zoomInvocations(tauri))
      .toContain(1.25);

    dialog = await openSettingsAppearance(page);
    await expect(interfaceButton(dialog, 125)).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  test("keeps the selected preset in sync with manual zoom shortcuts", async ({
    page,
    viteServer,
  }) => {
    const tauri = await openApp(page, viteServer.url);
    const dialog = await openSettingsAppearance(page);
    await expect(interfaceButton(dialog, 100)).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    await page.keyboard.press("Control+=");
    await expect
      .poll(() => zoomInvocations(tauri).at(-1))
      .toBe(1.1);
    await expect(interfaceButton(dialog, 110)).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(interfaceButton(dialog, 100)).toHaveAttribute(
      "aria-pressed",
      "false",
    );

    await interfaceButton(dialog, 150).click();
    await expect
      .poll(() => zoomInvocations(tauri).at(-1))
      .toBe(1.5);
    await expect(interfaceButton(dialog, 150)).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    await page.keyboard.press("Control+-");
    await expect
      .poll(() => zoomInvocations(tauri).at(-1))
      .toBe(1.4);
    await expect(interfaceButton(dialog, 150)).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(
      await page.evaluate((key) => localStorage.getItem(key), ZOOM_STORAGE_KEY),
    ).toBe("140");
  });
});
