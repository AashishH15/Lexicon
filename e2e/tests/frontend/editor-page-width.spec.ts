import type { Locator, Page } from "@playwright/test";
import { expect, mockTauriIpc, test } from "../../fixtures/frontend";

const WIDTH_STORAGE_KEY = "lexicon:editorWidth";

async function openApp(
  page: Page,
  url: string,
  viewport: { width: number; height: number },
) {
  await page.setViewportSize(viewport);
  await mockTauriIpc(page);
  await page.addInitScript(() => {
    localStorage.setItem("lexicon:aiSetupDone", "true");
  });
  await page.goto(url);
  await expect(page.locator(".ProseMirror")).toBeVisible();
}

async function openSettingsAppearance(page: Page): Promise<Locator> {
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

function editorWidthSection(dialog: Locator): Locator {
  return dialog.locator('[data-setting-key="editor-width"]');
}

function editorWidthButton(dialog: Locator, label: string): Locator {
  return editorWidthSection(dialog).getByRole("button", {
    name: label,
    exact: true,
  });
}

async function closeSettings(page: Page) {
  await page.locator('button[aria-label="Close settings"]').click();
  await expect(
    page.locator('div[role="dialog"][aria-labelledby="settings-title"]'),
  ).toBeHidden();
}

async function pageMetrics(page: Page) {
  return page.evaluate(() => {
    const surround = document.querySelector(".lex-editor-surround");
    const pageEl = document.querySelector(".lex-page-wrapper");
    if (!(surround instanceof HTMLElement) || !(pageEl instanceof HTMLElement)) {
      throw new Error("Editor layout is not mounted");
    }
    const s = surround.getBoundingClientRect();
    const p = pageEl.getBoundingClientRect();
    const contentLeft = s.left + surround.clientLeft;
    const contentRight = contentLeft + surround.clientWidth;
    return {
      editorWidth: surround.dataset.editorWidth ?? null,
      pageMaxWidth: getComputedStyle(pageEl).maxWidth,
      surroundOuterWidth: s.width,
      surroundWidth: surround.clientWidth,
      pageWidth: p.width,
      leftGap: p.left - contentLeft,
      rightGap: contentRight - p.right,
      documentOverflow:
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
      surroundOverflow: surround.scrollWidth - surround.clientWidth,
    };
  });
}

async function panelOpen(page: Page, side: "left" | "right") {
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
    const margin = parseFloat(
      panelSide === "left" ? style.marginLeft : style.marginRight,
    );
    return margin === 0;
  }, side);
}

function expectCenteredCanvas(
  metrics: Awaited<ReturnType<typeof pageMetrics>>,
  id: string,
  width: number,
) {
  expect(metrics.editorWidth).toBe(id);
  expect(Math.abs(metrics.pageWidth - width)).toBeLessThanOrEqual(1);
  expect(Math.abs(metrics.leftGap - metrics.rightGap)).toBeLessThanOrEqual(1);
}

function expectFullWidthCanvas(
  metrics: Awaited<ReturnType<typeof pageMetrics>>,
) {
  expect(metrics.editorWidth).toBe("full");
  expect(
    Math.abs(metrics.pageWidth - metrics.surroundWidth),
  ).toBeLessThanOrEqual(1);
  expect(Math.abs(metrics.leftGap)).toBeLessThanOrEqual(1);
  expect(Math.abs(metrics.rightGap)).toBeLessThanOrEqual(1);
}

test.describe("Editor page width", () => {
  test("defaults to the centered 700px Standard column", async ({
    page,
    viteServer,
  }) => {
    await openApp(page, viteServer.url, { width: 1920, height: 1000 });

    const metrics = await pageMetrics(page);
    expect(metrics.surroundWidth).toBeGreaterThan(900);
    expectCenteredCanvas(metrics, "standard", 700);
    expect(metrics.pageMaxWidth).toBe("700px");
  });

  test("applies Narrow, Standard, Wide, and Full with exact canvas geometry", async ({
    page,
    viteServer,
  }) => {
    await openApp(page, viteServer.url, { width: 1920, height: 1000 });
    const dialog = await openSettingsAppearance(page);

    await expect(editorWidthButton(dialog, "Standard")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expectCenteredCanvas(await pageMetrics(page), "standard", 700);

    for (const [label, id, width] of [
      ["Narrow", "narrow", 600],
      ["Wide", "wide", 960],
    ] as const) {
      await editorWidthButton(dialog, label).click();
      await expect(editorWidthButton(dialog, label)).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      expect(
        await page.evaluate(
          (key) => localStorage.getItem(key),
          WIDTH_STORAGE_KEY,
        ),
      ).toBe(id);
      const metrics = await pageMetrics(page);
      expectCenteredCanvas(metrics, id, width);
      expect(metrics.pageMaxWidth).toBe(`${width}px`);
    }

    await editorWidthButton(dialog, "Full").click();
    await expect(editorWidthButton(dialog, "Full")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    const fullMetrics = await pageMetrics(page);
    expectFullWidthCanvas(fullMetrics);
    expect(fullMetrics.pageMaxWidth).toBe("none");
    expect(
      await page.evaluate(
        (key) => localStorage.getItem(key),
        WIDTH_STORAGE_KEY,
      ),
    ).toBe("full");

    await editorWidthButton(dialog, "Standard").click();
    expectCenteredCanvas(await pageMetrics(page), "standard", 700);
  });

  test("persists a selected width across reload and clears it on Reset to Default", async ({
    page,
    viteServer,
  }) => {
    await openApp(page, viteServer.url, { width: 1920, height: 1000 });
    let dialog = await openSettingsAppearance(page);
    await editorWidthButton(dialog, "Wide").click();
    await expect
      .poll(() =>
        page.evaluate((key) => localStorage.getItem(key), WIDTH_STORAGE_KEY),
      )
      .toBe("wide");
    await closeSettings(page);

    await page.reload();
    await expect(page.locator(".ProseMirror")).toBeVisible();
    expectCenteredCanvas(await pageMetrics(page), "wide", 960);

    dialog = await openSettingsAppearance(page);
    await expect(editorWidthButton(dialog, "Wide")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    const reset = dialog.getByRole("button", {
      name: /Reset to Default/,
    });
    await expect(reset).toBeEnabled();
    await reset.click();

    await expect
      .poll(() =>
        page.evaluate((key) => localStorage.getItem(key), WIDTH_STORAGE_KEY),
      )
      .toBeNull();
    await expect(editorWidthButton(dialog, "Standard")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(reset).toBeDisabled();
    expectCenteredCanvas(await pageMetrics(page), "standard", 700);

    await closeSettings(page);
    expectCenteredCanvas(await pageMetrics(page), "standard", 700);
  });

  test("keeps Wide and Full layouts free of horizontal overflow across window widths", async ({
    page,
    viteServer,
  }) => {
    await openApp(page, viteServer.url, { width: 1400, height: 900 });
    let dialog = await openSettingsAppearance(page);
    await editorWidthButton(dialog, "Wide").click();
    await closeSettings(page);

    const viewports = [
      { width: 1400, leftOpen: true, rightOpen: true },
      { width: 1200, leftOpen: true, rightOpen: true },
      { width: 1100, leftOpen: false, rightOpen: true },
      { width: 950, leftOpen: false, rightOpen: false },
    ] as const;

    for (const viewport of viewports) {
      await page.setViewportSize({ width: viewport.width, height: 900 });
      await expect
        .poll(() => panelOpen(page, "left"), { timeout: 3000 })
        .toBe(viewport.leftOpen);
      await expect
        .poll(() => panelOpen(page, "right"), { timeout: 3000 })
        .toBe(viewport.rightOpen);

      const metrics = await pageMetrics(page);
      expect(metrics.editorWidth).toBe("wide");
      expect(metrics.documentOverflow).toBeLessThanOrEqual(0);
      expect(metrics.surroundOverflow).toBeLessThanOrEqual(0);
      expect(metrics.pageWidth).toBeLessThanOrEqual(961);
      expect(metrics.pageWidth).toBeLessThanOrEqual(
        metrics.surroundWidth + 1,
      );
      expect(
        Math.abs(metrics.leftGap - metrics.rightGap),
      ).toBeLessThanOrEqual(1);
    }

    await page.setViewportSize({ width: 1400, height: 900 });
    dialog = await openSettingsAppearance(page);
    await editorWidthButton(dialog, "Full").click();
    await closeSettings(page);

    for (const viewport of viewports) {
      await page.setViewportSize({ width: viewport.width, height: 900 });
      await expect
        .poll(() => panelOpen(page, "left"), { timeout: 3000 })
        .toBe(viewport.leftOpen);
      await expect
        .poll(() => panelOpen(page, "right"), { timeout: 3000 })
        .toBe(viewport.rightOpen);

      const metrics = await pageMetrics(page);
      expectFullWidthCanvas(metrics);
      expect(metrics.documentOverflow).toBeLessThanOrEqual(0);
      expect(metrics.surroundOverflow).toBeLessThanOrEqual(0);
    }
  });

  test("keeps the toolbar and Clarity/Tone cards full pane width with Narrow selected", async ({
    page,
    viteServer,
  }) => {
    await openApp(page, viteServer.url, { width: 1920, height: 1000 });
    const dialog = await openSettingsAppearance(page);
    await editorWidthButton(dialog, "Narrow").click();
    await closeSettings(page);

    const layout = await page.evaluate(() => {
      const surround = document.querySelector(".lex-editor-surround");
      const pageEl = document.querySelector(".lex-page-wrapper");
      const toolbar = document.querySelector(
        '[role="toolbar"][aria-label="Formatting toolbar"]',
      );
      const clarityLabel = Array.from(
        document.querySelectorAll("span"),
      ).find((element) => element.textContent?.trim() === "Clarity Score");
      const cards = clarityLabel?.closest(".grid");
      if (
        !(surround instanceof HTMLElement) ||
        !(pageEl instanceof HTMLElement) ||
        !(toolbar instanceof HTMLElement) ||
        !(cards instanceof HTMLElement)
      ) {
        throw new Error("Editor layout is incomplete");
      }
      return {
        paneWidth: surround.getBoundingClientRect().width,
        pageWidth: pageEl.getBoundingClientRect().width,
        toolbarWidth: toolbar.getBoundingClientRect().width,
        cardsWidth: cards.getBoundingClientRect().width,
      };
    });

    expect(Math.abs(layout.pageWidth - 600)).toBeLessThanOrEqual(1);
    expect(Math.abs(layout.toolbarWidth - layout.paneWidth)).toBeLessThanOrEqual(
      1,
    );
    expect(Math.abs(layout.cardsWidth - layout.paneWidth)).toBeLessThanOrEqual(
      1,
    );
    expect(layout.toolbarWidth).toBeGreaterThan(layout.pageWidth + 100);
  });

  test("keeps print media expanded with max-width none when Narrow is selected", async ({
    page,
    viteServer,
  }) => {
    await openApp(page, viteServer.url, { width: 1920, height: 1000 });
    const dialog = await openSettingsAppearance(page);
    await editorWidthButton(dialog, "Narrow").click();
    await closeSettings(page);

    expect((await pageMetrics(page)).pageMaxWidth).toBe("600px");

    await page.emulateMedia({ media: "print" });
    await expect
      .poll(() =>
        page
          .locator(".lex-page-wrapper")
          .evaluate((element) => getComputedStyle(element).maxWidth),
      )
      .toBe("none");
    const printMetrics = await pageMetrics(page);
    expect(printMetrics.pageWidth).toBeGreaterThan(600);
  });
});
