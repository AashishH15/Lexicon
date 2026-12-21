import type { Page } from "@playwright/test";
import { expect, mockTauriIpc, test } from "../../fixtures/frontend";

async function openApp(
  page: Page,
  url: string,
  viewport: { width: number; height: number },
  init?: () => void,
) {
  await page.setViewportSize(viewport);
  await mockTauriIpc(page);
  await page.addInitScript(() => {
    localStorage.setItem("lexicon:aiSetupDone", "true");
  });
  if (init) {
    await page.addInitScript(init);
  }
  await page.goto(url);
  await expect(page.locator(".ProseMirror")).toBeVisible();
}

async function panelMargin(page: Page, side: "left" | "right") {
  return page.evaluate((panelSide) => {
    const label =
      panelSide === "left"
        ? "Collapse left panel"
        : "Collapse right panel";
    const button = document.querySelector(`button[aria-label="${label}"]`);
    const panel = button?.closest("aside")?.parentElement;
    if (!panel) {
      throw new Error(`Missing ${panelSide} panel`);
    }
    const style = getComputedStyle(panel);
    return parseFloat(
      panelSide === "left" ? style.marginLeft : style.marginRight,
    );
  }, side);
}

async function expectPanelState(
  page: Page,
  side: "left" | "right",
  open: boolean,
) {
  const expectedMargin = open ? 0 : side === "left" ? -175 : -300;
  await expect
    .poll(() => panelMargin(page, side), { timeout: 3000 })
    .toBe(expectedMargin);
  await expect(
    page.getByRole("button", {
      name: side === "left" ? "Show left panel" : "Show right panel",
    }),
  ).toHaveAttribute("tabindex", open ? "-1" : "0");
}

test.describe("Responsive side panels", () => {
  test("auto-collapses the left panel below 1200px and both panels below 1000px", async ({
    page,
    viteServer,
  }) => {
    await openApp(page, viteServer.url, { width: 1200, height: 900 });
    await expectPanelState(page, "left", true);
    await expectPanelState(page, "right", true);

    await page.setViewportSize({ width: 1199, height: 900 });
    await expectPanelState(page, "left", false);
    await expectPanelState(page, "right", true);

    await page.setViewportSize({ width: 1000, height: 900 });
    await expectPanelState(page, "left", false);
    await expectPanelState(page, "right", true);

    await page.setViewportSize({ width: 999, height: 900 });
    await expectPanelState(page, "left", false);
    await expectPanelState(page, "right", false);

    await page.setViewportSize({ width: 1200, height: 900 });
    await expectPanelState(page, "left", true);
    await expectPanelState(page, "right", true);
  });

  test("keeps the saved preference when the rail reopens an auto-collapsed panel", async ({
    page,
    viteServer,
  }) => {
    await openApp(
      page,
      viteServer.url,
      { width: 1100, height: 900 },
      () => {
        localStorage.setItem("lexicon:leftPanelOpen", "false");
      },
    );
    await expectPanelState(page, "left", false);
    await expectPanelState(page, "right", true);

    await page.getByRole("button", { name: "Show left panel" }).click();
    await expectPanelState(page, "left", true);
    expect(
      await page.evaluate(() =>
        localStorage.getItem("lexicon:leftPanelOpen"),
      ),
    ).toBe("false");

    await page.setViewportSize({ width: 1300, height: 900 });
    await expectPanelState(page, "left", false);
    await expectPanelState(page, "right", true);

    await page.getByRole("button", { name: "Show left panel" }).click();
    await expectPanelState(page, "left", true);
    expect(
      await page.evaluate(() =>
        localStorage.getItem("lexicon:leftPanelOpen"),
      ),
    ).toBe("true");
  });

  test("temporarily reopens both panels from the rails at narrow width", async ({
    page,
    viteServer,
  }) => {
    await openApp(page, viteServer.url, { width: 900, height: 900 });
    await expectPanelState(page, "left", false);
    await expectPanelState(page, "right", false);

    await page.getByRole("button", { name: "Show left panel" }).click();
    await expectPanelState(page, "left", true);
    await expectPanelState(page, "right", false);
    expect(
      await page.evaluate(() =>
        localStorage.getItem("lexicon:leftPanelOpen"),
      ),
    ).toBe(null);

    await page.getByRole("button", { name: "Show right panel" }).click();
    await expectPanelState(page, "left", true);
    await expectPanelState(page, "right", true);
    expect(
      await page.evaluate(() =>
        localStorage.getItem("lexicon:rightPanelOpen"),
      ),
    ).toBe(null);

    await page.getByRole("button", { name: "Collapse left panel" }).click();
    await expectPanelState(page, "left", false);
    await expectPanelState(page, "right", true);
    expect(
      await page.evaluate(() =>
        localStorage.getItem("lexicon:leftPanelOpen"),
      ),
    ).toBe(null);

    await page.setViewportSize({ width: 1250, height: 900 });
    await expectPanelState(page, "left", true);
    await expectPanelState(page, "right", true);
  });
});
