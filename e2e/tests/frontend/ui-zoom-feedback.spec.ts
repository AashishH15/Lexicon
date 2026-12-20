import { expect, mockTauriIpc, test } from "../../fixtures/frontend";

const ZOOM_STORAGE_KEY = "lexicon:uiZoom";
const PAPER_TEXTURE_STORAGE_KEY = "lexicon:paperTexture";

test.describe("UI zoom feedback", () => {
  test("offers a clickable Reset button on the pill", async ({ page, viteServer }) => {
    const tauri = await mockTauriIpc(page);
    await page.addInitScript(() => {
      localStorage.setItem("lexicon:aiSetupDone", "true");
    });

    await page.goto(viteServer.url);
    await expect(page.locator(".ProseMirror")).toBeVisible();

    await page.keyboard.press("Control+=");
    await page.keyboard.press("Control+=");
    const toast = page.getByTestId("ui-zoom-toast");
    await expect(toast).toContainText("120%");

    const resetButton = page.getByRole("button", {
      name: "Reset zoom to 100%",
    });
    await expect(resetButton).toBeVisible();
    await resetButton.click();

    await expect(toast).toContainText("100%");
    await expect(toast).not.toContainText("Maximum");
    expect(
      await page.evaluate(
        ([key]) => localStorage.getItem(key),
        [ZOOM_STORAGE_KEY],
      ),
    ).toBe("100");

    const zoomValues = tauri.invokes
      .filter((entry) => entry.cmd === "plugin:webview|set_webview_zoom")
      .map((entry) => (entry.args as { value?: number }).value);
    expect(zoomValues.at(-1)).toBe(1);

    await page.mouse.move(10, 10);
    await expect(toast).toHaveCount(0, { timeout: 2500 });
  });

  test("keeps the pill up while hovered and dismisses it after the pointer leaves", async ({
    page,
    viteServer,
  }) => {
    await mockTauriIpc(page);
    await page.addInitScript(() => {
      localStorage.setItem("lexicon:aiSetupDone", "true");
    });

    await page.goto(viteServer.url);
    await expect(page.locator(".ProseMirror")).toBeVisible();

    const toast = page.getByTestId("ui-zoom-toast");
    await page.keyboard.press("Control+=");
    await expect(toast).toContainText("110%");

    await toast.hover();
    await page.waitForTimeout(1800);
    await expect(toast).toBeVisible();
    await expect(toast).not.toHaveAttribute("data-closing", "true");
    expect(await toast.evaluate((element) => getComputedStyle(element).opacity)).toBe(
      "1",
    );

    await page.mouse.move(10, 10);
    await page.waitForTimeout(500);
    await expect(toast).toBeVisible();
    await expect(toast).toHaveCount(0, { timeout: 2500 });
  });

  test("plays the closing fade before unmounting the pill", async ({
    page,
    viteServer,
  }) => {
    await mockTauriIpc(page);
    await page.addInitScript(() => {
      localStorage.setItem("lexicon:aiSetupDone", "true");
    });

    await page.goto(viteServer.url);
    await expect(page.locator(".ProseMirror")).toBeVisible();

    const toast = page.getByTestId("ui-zoom-toast");
    await page.keyboard.press("Control+=");
    await expect(toast).toContainText("110%");

    const fade = await toast.evaluate(
      (element) =>
        new Promise<{
          connected: boolean;
          firstOpacity: number;
          secondOpacity: number;
          runningAnimations: number;
        }>((resolve) => {
          const sample = () => {
            requestAnimationFrame(() => {
              const runningAnimations = element
                .getAnimations()
                .filter((animation) => animation.playState === "running").length;
              const firstOpacity = Number(
                getComputedStyle(element).opacity,
              );
              setTimeout(() => {
                resolve({
                  connected: element.isConnected,
                  firstOpacity,
                  secondOpacity: Number(getComputedStyle(element).opacity),
                  runningAnimations,
                });
              }, 60);
            });
          };

          if (element.getAttribute("data-closing") === "true") {
            sample();
            return;
          }

          const observer = new MutationObserver(() => {
            if (element.getAttribute("data-closing") === "true") {
              observer.disconnect();
              sample();
            }
          });
          observer.observe(element, {
            attributes: true,
            attributeFilter: ["data-closing"],
          });
        }),
    );

    expect(fade.connected).toBe(true);
    expect(fade.runningAnimations).toBeGreaterThan(0);
    expect(fade.firstOpacity).toBeLessThanOrEqual(1);
    expect(fade.secondOpacity).toBeLessThan(fade.firstOpacity);
    expect(fade.secondOpacity).toBeGreaterThan(0);
  });

  test("updates the pill in place across rapid zoom steps", async ({
    page,
    viteServer,
  }) => {
    await mockTauriIpc(page);
    await page.addInitScript(() => {
      localStorage.setItem("lexicon:aiSetupDone", "true");
    });

    await page.goto(viteServer.url);
    await expect(page.locator(".ProseMirror")).toBeVisible();

    const toast = page.getByTestId("ui-zoom-toast");
    await page.keyboard.press("Control+=");
    await expect(toast).toContainText("110%");
    await page.waitForTimeout(250);
    await toast.evaluate((element) => {
      (window as Window & { __zoomToast?: Element }).__zoomToast = element;
    });

    await page.keyboard.press("Control+=");
    await expect(toast).toContainText("120%");

    const state = await page.evaluate(() => {
      const current = document.querySelector('[data-testid="ui-zoom-toast"]');
      const first = (window as Window & { __zoomToast?: Element })
        .__zoomToast;
      if (!current) return null;
      return {
        sameNode: current === first,
        opacity: Number(getComputedStyle(current).opacity),
        runningAnimations: current
          .getAnimations()
          .filter((animation) => animation.playState === "running").length,
      };
    });

    expect(state).toEqual({
      sameNode: true,
      opacity: 1,
      runningAnimations: 0,
    });
  });

  test("keeps keyboard focus on Reset after activating it", async ({
    page,
    viteServer,
  }) => {
    await mockTauriIpc(page);
    await page.addInitScript(() => {
      localStorage.setItem("lexicon:aiSetupDone", "true");
    });

    await page.goto(viteServer.url);
    await expect(page.locator(".ProseMirror")).toBeVisible();

    await page.keyboard.press("Control+=");
    await page.keyboard.press("Control+=");
    const toast = page.getByTestId("ui-zoom-toast");
    await expect(toast).toContainText("120%");

    const resetButton = page.getByRole("button", {
      name: "Reset zoom to 100%",
    });
    await resetButton.focus();
    await expect(resetButton).toBeFocused();
    await page.keyboard.press("Enter");

    await expect(toast).toContainText("100%");
    await expect(resetButton).toBeFocused();
  });

  test("matches every paper texture and uses a magnifying-glass icon", async ({
    page,
    viteServer,
  }) => {
    await mockTauriIpc(page);
    await page.addInitScript(() => {
      localStorage.setItem("lexicon:aiSetupDone", "true");
    });

    await page.goto(viteServer.url);
    await expect(page.locator(".ProseMirror")).toBeVisible();

    const toast = page.getByTestId("ui-zoom-toast");
    const themes = [
      {
        id: "plain-white",
        background: "rgb(255, 255, 255)",
        border: "rgb(234, 234, 234)",
        color: "rgb(17, 17, 17)",
      },
      {
        id: "warm-cream",
        background: "rgb(254, 251, 240)",
        border: "rgb(243, 238, 224)",
        color: "rgb(17, 17, 17)",
      },
      {
        id: "linen",
        background: "rgb(245, 239, 224)",
        border: "rgb(226, 218, 205)",
        color: "rgb(17, 17, 17)",
      },
      {
        id: "newsprint",
        background: "rgb(242, 243, 241)",
        border: "rgb(226, 228, 224)",
        color: "rgb(17, 17, 17)",
      },
      {
        id: "dark-slate",
        background: "rgb(44, 44, 44)",
        border: "rgb(58, 58, 58)",
        color: "rgb(237, 236, 232)",
      },
    ];

    for (const theme of themes) {
      await page.evaluate(
        ([textureKey, zoomKey, id]) => {
          localStorage.setItem(textureKey, id);
          if (id === "dark-slate") localStorage.setItem(zoomKey, "290");
        },
        [PAPER_TEXTURE_STORAGE_KEY, ZOOM_STORAGE_KEY, theme.id],
      );
      await page.reload();
      await expect(page.locator(".ProseMirror")).toBeVisible();
      await expect(toast).toHaveCount(0);

      await page.keyboard.press("Control+=");
      await expect(toast).toBeVisible();
      await expect(toast).not.toContainText("Zoom");
      await expect(toast.locator("svg")).toHaveCount(2);

      const styles = await toast.evaluate((element) => {
        const computed = getComputedStyle(element);
        return {
          background: computed.backgroundColor,
          border: computed.borderTopColor,
          color: computed.color,
        };
      });
      expect(styles).toEqual({
        background: theme.background,
        border: theme.border,
        color: theme.color,
      });

      if (theme.id === "dark-slate") {
        await expect(toast).toContainText("Maximum");
        const capStyles = await toast
          .locator("span", { hasText: "Maximum" })
          .evaluate((element) => {
            const computed = getComputedStyle(element);
            return {
              background: computed.backgroundColor,
              color: computed.color,
            };
          });
        expect(capStyles).toEqual({
          background: "rgb(58, 58, 58)",
          color: "rgb(237, 236, 232)",
        });
      }
    }
  });

  test("shows a transient zoom pill and flags the min and max caps", async ({
    page,
    viteServer,
  }) => {
    await mockTauriIpc(page);
    await page.addInitScript(() => {
      localStorage.setItem("lexicon:aiSetupDone", "true");
    });

    await page.goto(viteServer.url);
    await expect(page.locator(".ProseMirror")).toBeVisible();

    const toast = page.getByTestId("ui-zoom-toast");
    const announcer = page.getByTestId("ui-zoom-announcer");
    await expect(toast).toHaveCount(0);

    await page.keyboard.press("Control+=");
    await expect(toast).toBeVisible();
    await expect(toast).toContainText("110%");
    await expect(announcer).toHaveText("Zoom 110 percent");

    // Still up halfway through its lifetime, then gone after about a second.
    await page.waitForTimeout(450);
    await expect(toast).toBeVisible();
    await expect(toast).toHaveCount(0, { timeout: 2500 });

    // Jump near the ceiling, reload to restore, then press through the cap.
    await page.evaluate(
      ([key]) => localStorage.setItem(key, "290"),
      [ZOOM_STORAGE_KEY],
    );
    await page.reload();
    await expect(page.locator(".ProseMirror")).toBeVisible();
    await expect(toast).toHaveCount(0);

    await page.keyboard.press("Control+=");
    await expect(toast).toContainText("300%");
    await expect(toast).toContainText("Maximum");
    await expect(announcer).toHaveText("Zoom 300 percent, maximum");

    // Another zoom-in at the cap re-shows the capped pill.
    await expect(toast).toHaveCount(0, { timeout: 2500 });
    await page.keyboard.press("Control+=");
    await expect(toast).toBeVisible();
    await expect(toast).toContainText("Maximum");

    // Same at the floor.
    await page.evaluate(
      ([key]) => localStorage.setItem(key, "60"),
      [ZOOM_STORAGE_KEY],
    );
    await page.reload();
    await expect(page.locator(".ProseMirror")).toBeVisible();
    await page.keyboard.press("Control+-");
    await page.keyboard.press("Control+-");
    await expect(toast).toContainText("50%");
    await expect(toast).toContainText("Minimum");
    await expect(announcer).toHaveText("Zoom 50 percent, minimum");
  });
});
