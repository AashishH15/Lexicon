import { expect, test } from "../../fixtures/website";

const PAGES = [
  { file: "index.html", expectedTitle: /Lexicon/i },
  { file: "benchmark.html", expectedTitle: /Benchmark/i },
  { file: "privacy.html", expectedTitle: /Privacy/i },
  { file: "terms.html", expectedTitle: /Terms/i },
];

test.describe("Website Marketing Pages & Navigation", () => {
  for (const { file, expectedTitle } of PAGES) {
    test(`serves ${file} with zero page errors and valid local assets`, async ({
      page,
      websiteServer,
    }) => {
      const pageErrors: string[] = [];
      const failedLocalRequests: string[] = [];

      await page.route("https://api.github.com/**", (route) => route.abort());
      await page.route("https://fonts.googleapis.com/**", (route) =>
        route.abort(),
      );

      page.on("pageerror", (err) => pageErrors.push(err.message));
      page.on("response", (res) => {
        const resUrl = new URL(res.url());
        if (
          resUrl.origin === new URL(websiteServer.url).origin &&
          res.status() >= 400
        ) {
          failedLocalRequests.push(`${res.status()} ${resUrl.pathname}`);
        }
      });

      const response = await page.goto(`${websiteServer.url}/${file}`);
      expect(response?.status()).toBe(200);
      await expect(page).toHaveTitle(expectedTitle);
      await expect(page.locator("header, nav").first()).toBeVisible();

      expect(pageErrors).toEqual([]);
      expect(failedLocalRequests).toEqual([]);
    });
  }

  test("homepage header keeps only primary navigation links", async ({
    page,
    websiteServer,
  }) => {
    await page.route("https://api.github.com/**", (route) => route.abort());
    await page.route("https://fonts.googleapis.com/**", (route) =>
      route.abort(),
    );

    await page.goto(`${websiteServer.url}/index.html`);

    const navLinks = page.locator("#nav-links a");
    const expectedLinks = [
      { label: "Features", href: "#features" },
      { label: "Benchmark", href: "benchmark.html" },
      { label: "Extension", href: "#extension" },
      { label: "FAQ", href: "#faq" },
      { label: "Support", href: "#support" },
    ];

    await expect(navLinks).toHaveText(expectedLinks.map(({ label }) => label));
    for (const [index, link] of expectedLinks.entries()) {
      await expect(navLinks.nth(index)).toBeVisible();
      await expect(navLinks.nth(index)).toHaveAttribute("href", link.href);
    }
    await expect(page.locator(".btn-nav-github")).toBeVisible();
    await expect(page.locator("#nav-toggle")).toBeHidden();
  });

  test("shows the benchmark last-updated date", async ({
    page,
    websiteServer,
  }) => {
    await page.route("https://fonts.googleapis.com/**", (route) =>
      route.abort(),
    );

    await page.goto(`${websiteServer.url}/benchmark.html`);

    const lastUpdated = page.locator("#benchmark-last-updated");
    await expect(lastUpdated).toHaveAttribute("datetime", "2026-12-24");
    await expect(lastUpdated).toHaveText("December 24, 2026");
    await expect(page.locator(".benchmark-meta")).toContainText(
      "Last updated:",
    );
  });

  test("toggles mobile hamburger navigation menu on narrow viewports", async ({
    page,
    websiteServer,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.route("https://api.github.com/**", (route) => route.abort());
    await page.route("https://fonts.googleapis.com/**", (route) =>
      route.abort(),
    );

    await page.goto(`${websiteServer.url}/index.html`);

    const toggle = page.locator("#nav-toggle");
    const links = page.locator("#nav-links");
    await expect(toggle).toBeVisible();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(links).not.toHaveClass(/\bis-open\b/);

    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(links).toHaveClass(/\bis-open\b/);

    await page.keyboard.press("Escape");
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(links).not.toHaveClass(/\bis-open\b/);
  });

  test("switches 4-tab real-app gallery cleanly with zero height drift at 1440px, 440px, and 320px", async ({
    page,
    websiteServer,
  }) => {
    await page.route("https://api.github.com/**", (route) => route.abort());
    await page.route("https://fonts.googleapis.com/**", (route) =>
      route.abort(),
    );

    for (const vp of [
      { width: 1440, height: 900 },
      { width: 440, height: 956 },
      { width: 320, height: 956 },
    ]) {
      await page.setViewportSize(vp);
      await page.goto(`${websiteServer.url}/index.html`, {
        waitUntil: "networkidle",
      });

      const gallery = page.locator("#app-gallery");
      await gallery.scrollIntoViewIfNeeded();
      const frame = page.locator("#gallery-frame");
      const tabs = gallery.locator('[role="tab"]');
      const panels = gallery.locator('[role="tabpanel"]');

      await expect(tabs).toHaveCount(4);
      await expect(panels).toHaveCount(4);

      const frameHeights: number[] = [];
      const shellHeights: number[] = [];

      for (let i = 0; i < 4; i++) {
        if (i === 0) {
          await expect(tabs.nth(0)).toHaveAttribute("aria-selected", "true");
        } else {
          await tabs.nth(i - 1).focus();
          await page.keyboard.press("ArrowRight");
          await expect(tabs.nth(i)).toHaveAttribute("aria-selected", "true");
          await expect(tabs.nth(i)).toBeFocused();
        }

        const panel = panels.nth(i);
        await expect(panel).toHaveAttribute("aria-hidden", "false");
        const img = panel.locator("img");
        await img.evaluate(async (el: HTMLImageElement) => {
          el.loading = "eager";
          if (!el.complete) {
            await new Promise<void>((resolve, reject) => {
              el.addEventListener("load", () => resolve(), { once: true });
              el.addEventListener("error", () => reject(new Error(`Failed: ${el.src}`)), { once: true });
            });
          }
          if (el.naturalWidth === 0) {
            throw new Error(`naturalWidth is 0 for ${el.src}`);
          }
        });

        const naturalWidth = await img.evaluate(
          (el: HTMLImageElement) => el.naturalWidth,
        );
        expect(naturalWidth).toBeGreaterThan(0);

        const dims = await page.evaluate(() => ({
          frameH:
            Math.round(
              document.getElementById("gallery-frame")!.getBoundingClientRect()
                .height * 10,
            ) / 10,
          shellH:
            Math.round(
              document.getElementById("app-gallery")!.getBoundingClientRect()
                .height * 10,
            ) / 10,
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
        }));
        frameHeights.push(dims.frameH);
        shellHeights.push(dims.shellH);
        expect(dims.scrollWidth).toBeLessThanOrEqual(dims.innerWidth);
      }

      // Confirm ArrowLeft wraps cleanly back to tab index 2
      await page.keyboard.press("ArrowLeft");
      await expect(tabs.nth(2)).toHaveAttribute("aria-selected", "true");

      expect(Math.max(...frameHeights) - Math.min(...frameHeights)).toBe(0);
      expect(Math.max(...shellHeights) - Math.min(...shellHeights)).toBe(0);
    }
  });
});

for (const width of [320, 440]) {
  test.describe(`Homepage mobile layout at ${width}px`, () => {
    test.use({
      viewport: { width, height: 956 },
      isMobile: true,
      hasTouch: true,
    });

    test("fits within the mobile visual viewport", async ({
      page,
      websiteServer,
    }) => {
      const pageErrors: string[] = [];
      page.on("pageerror", (err) => pageErrors.push(err.message));

      await page.route("https://api.github.com/**", (route) => route.abort());
      await page.route("https://fonts.googleapis.com/**", (route) =>
        route.abort(),
      );

      await page.goto(`${websiteServer.url}/index.html`);

      const metrics = await page.evaluate(() => ({
        innerWidth: window.innerWidth,
        visualViewportWidth:
          window.visualViewport?.width ?? window.innerWidth,
        scrollWidth: document.documentElement.scrollWidth,
      }));

      expect(metrics.innerWidth).toBeLessThanOrEqual(
        metrics.visualViewportWidth,
      );
      expect(metrics.scrollWidth).toBeLessThanOrEqual(
        metrics.visualViewportWidth,
      );

      const toggle = page.locator("#nav-toggle");
      await expect(toggle).toBeVisible();
      const toggleBox = await toggle.boundingBox();
      expect(toggleBox).not.toBeNull();
      expect(toggleBox!.x).toBeGreaterThanOrEqual(0);
      expect(toggleBox!.x + toggleBox!.width).toBeLessThanOrEqual(
        metrics.visualViewportWidth,
      );

      await toggle.click();
      await expect(toggle).toHaveAttribute("aria-expanded", "true");
      await expect(page.locator("#nav-links")).toHaveClass(/\bis-open\b/);

      const chromeBtn = page.locator("#dl-extension-chrome");
      const firefoxBtn = page.locator("#dl-extension-firefox");
      await expect(chromeBtn).toHaveAttribute("aria-disabled", "true");
      await expect(chromeBtn).not.toHaveAttribute("href", /.+/);
      await expect(chromeBtn).toHaveAttribute(
        "data-store-url",
        "https://chromewebstore.google.com/detail/mpobgieneiepladgdcdmjneggffjaoai",
      );
      await expect(chromeBtn.locator(".extension-dl-tag")).toBeVisible();
      await expect(chromeBtn.locator(".extension-dl-tag")).toContainText("In review");
      await expect(firefoxBtn).toHaveAttribute("aria-disabled", "true");
      await expect(firefoxBtn).not.toHaveAttribute("href", /.+/);
      await expect(firefoxBtn).toHaveAttribute(
        "data-store-url",
        "https://addons.mozilla.org/en-US/firefox/addon/lexicon-writer/",
      );
      await expect(firefoxBtn.locator(".extension-dl-tag")).toBeVisible();
      await expect(firefoxBtn.locator(".extension-dl-tag")).toContainText("In review");
      expect(pageErrors).toEqual([]);
    });

    test("keeps Export & Theme Studio card height stable across all status and theme states", async ({
      page,
      websiteServer,
    }) => {
      await page.route("https://api.github.com/**", (route) => route.abort());
      await page.route("https://fonts.googleapis.com/**", (route) =>
        route.abort(),
      );

      await page.goto(`${websiteServer.url}/index.html`);

      const heights = await page.evaluate(async () => {
        const card = document.getElementById("export-demo-card")!;
        const statusBadge = document.getElementById("export-status-badge")!;
        const formatBtns = Array.from(
          card.querySelectorAll<HTMLButtonElement>(".export-chip"),
        );
        const themeBtns = Array.from(
          card.querySelectorAll<HTMLButtonElement>(".export-preset-chip"),
        );
        const statusTexts = [
          "Ready for 1-click export",
          "Rendering DOCX…",
          "Export Complete ✓",
        ];
        const samples: Array<{ state: string; height: number }> = [];

        for (const formatBtn of formatBtns) {
          for (const themeBtn of themeBtns) {
            formatBtn.click();
            themeBtn.click();
            for (const text of statusTexts) {
              statusBadge.textContent = text;
              samples.push({
                state: `${formatBtn.dataset.format}/${themeBtn.dataset.theme}/${text}`,
                height: Math.round(card.getBoundingClientRect().height * 10) / 10,
              });
            }
          }
        }
        return samples;
      });

      const values = heights.map((s) => s.height);
      const minHeight = Math.min(...values);
      const maxHeight = Math.max(...values);
      expect(
        maxHeight - minHeight,
        `Export card height jumped from ${minHeight}px to ${maxHeight}px: ${JSON.stringify(
          [heights.find((s) => s.height === minHeight), heights.find((s) => s.height === maxHeight)],
        )}`,
      ).toBeLessThanOrEqual(1);
    });

    test("keeps Express in English card height stable across all language and tone states", async ({
      page,
      websiteServer,
    }) => {
      await page.route("https://api.github.com/**", (route) => route.abort());
      await page.route("https://fonts.googleapis.com/**", (route) =>
        route.abort(),
      );

      await page.goto(`${websiteServer.url}/index.html`);

      const heights = await page.evaluate(() => {
        const card = document.getElementById("express-demo-card")!;
        const langBtns = Array.from(
          card.querySelectorAll<HTMLButtonElement>(".express-lang-btn"),
        );
        const toneBtns = Array.from(
          card.querySelectorAll<HTMLButtonElement>(".express-tone-btn"),
        );
        const samples: Array<{ state: string; height: number }> = [];

        for (const langBtn of langBtns) {
          for (const toneBtn of toneBtns) {
            langBtn.click();
            toneBtn.click();
            samples.push({
              state: `${langBtn.dataset.lang}/${toneBtn.dataset.tone}`,
              height: Math.round(card.getBoundingClientRect().height * 10) / 10,
            });
          }
        }
        return samples;
      });

      const values = heights.map((s) => s.height);
      const minHeight = Math.min(...values);
      const maxHeight = Math.max(...values);
      expect(
        maxHeight - minHeight,
        `Express card height jumped from ${minHeight}px to ${maxHeight}px: ${JSON.stringify(
          [heights.find((s) => s.height === minHeight), heights.find((s) => s.height === maxHeight)],
        )}`,
      ).toBeLessThanOrEqual(1);
    });

    test("keeps Appearance Studio card height stable across all typography, paper, and reading states", async ({
      page,
      websiteServer,
    }) => {
      await page.route("https://api.github.com/**", (route) => route.abort());
      await page.route("https://fonts.googleapis.com/**", (route) =>
        route.abort(),
      );

      await page.goto(`${websiteServer.url}/index.html`);

      const heights = await page.evaluate(() => {
        const card = document.getElementById("appearance-demo-card")!;
        const typographyBtns = Array.from(
          card.querySelectorAll<HTMLButtonElement>(
            '.appearance-chip-group[data-group="typography"] .appearance-chip',
          ),
        );
        const paperBtns = Array.from(
          card.querySelectorAll<HTMLButtonElement>(
            '.appearance-chip-group[data-group="paper"] .appearance-chip',
          ),
        );
        const readingBtns = Array.from(
          card.querySelectorAll<HTMLButtonElement>(
            '.appearance-chip-group[data-group="reading"] .appearance-chip',
          ),
        );
        const samples: Array<{ state: string; height: number }> = [];

        for (const tBtn of typographyBtns) {
          for (const pBtn of paperBtns) {
            for (const rBtn of readingBtns) {
              tBtn.click();
              pBtn.click();
              rBtn.click();
              samples.push({
                state: `${tBtn.dataset.value}/${pBtn.dataset.value}/${rBtn.dataset.value}`,
                height: Math.round(card.getBoundingClientRect().height * 10) / 10,
              });
            }
          }
        }
        return samples;
      });

      const values = heights.map((s) => s.height);
      const minHeight = Math.min(...values);
      const maxHeight = Math.max(...values);
      expect(
        maxHeight - minHeight,
        `Appearance card height jumped from ${minHeight}px to ${maxHeight}px: ${JSON.stringify(
          [heights.find((s) => s.height === minHeight), heights.find((s) => s.height === maxHeight)],
        )}`,
      ).toBeLessThanOrEqual(1);
    });
  });
}
