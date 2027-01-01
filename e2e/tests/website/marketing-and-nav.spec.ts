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

  test("keeps clear vertical spacing between the GPU card and comparison table", async ({
    page,
    websiteServer,
  }) => {
    await page.route("https://api.github.com/**", (route) => route.abort());
    await page.route("https://fonts.googleapis.com/**", (route) =>
      route.abort(),
    );

    await page.goto(`${websiteServer.url}/index.html`);

    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      const gap = await page.evaluate(() => {
        const card = document.querySelector(
          ".privacy-full-section .hardware-card",
        );
        const table = document.querySelector(
          ".privacy-full-section .privacy-comparison-table",
        );
        if (!card || !table) return null;
        // The reveal transform only moves the table down, so the measured gap
        // is never smaller than the layout gap.
        return (
          table.getBoundingClientRect().top -
          card.parentElement!.getBoundingClientRect().bottom
        );
      });
      expect(gap).toBeGreaterThanOrEqual(32);
    }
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

  test("shows desktop-downloads CTA and mobile note on phones and tablets, not Windows touch laptops", async ({
    browser,
    websiteServer,
  }) => {
    const cases = [
      {
        name: "iPhone 13",
        viewport: { width: 390, height: 664 },
        ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 15_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Mobile/15E148 Safari/604.1",
        maxTouchPoints: 5,
        expectMobileCta: true,
      },
      {
        name: "iPad Pro 11",
        viewport: { width: 834, height: 1194 },
        ua: "Mozilla/5.0 (iPad; CPU OS 12_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Mobile/15E148 Safari/604.1",
        maxTouchPoints: 5,
        expectMobileCta: true,
      },
      {
        name: "iPadOS desktop UA",
        viewport: { width: 1024, height: 768 },
        ua: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15",
        maxTouchPoints: 5,
        expectMobileCta: true,
      },
      {
        name: "Pixel 5",
        viewport: { width: 393, height: 727 },
        ua: "Mozilla/5.0 (Linux; Android 11; Pixel 5) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/160.0.0.0 Mobile Safari/537.36",
        maxTouchPoints: 5,
        expectMobileCta: true,
      },
      {
        name: "Windows touch laptop",
        viewport: { width: 1366, height: 768 },
        ua: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/160.0.0.0 Safari/537.36",
        maxTouchPoints: 10,
        expectMobileCta: false,
      },
    ];

    const latestMock = {
      tag_name: "v0.10.3",
      html_url: "https://github.com/AashishH15/Lexicon/releases/tag/v0.10.3",
      assets: [
        {
          name: "Lexicon_0.10.3_x64-setup.exe",
          download_count: 10,
          browser_download_url:
            "https://github.com/AashishH15/Lexicon/releases/download/v0.10.3/Lexicon_0.10.3_x64-setup.exe",
        },
        {
          name: "Lexicon_0.10.3_aarch64.dmg",
          download_count: 10,
          browser_download_url:
            "https://github.com/AashishH15/Lexicon/releases/download/v0.10.3/Lexicon_0.10.3_aarch64.dmg",
        },
      ],
    };

    const beta10Mock = {
      tag_name: "v0.11.0-beta.10",
      prerelease: true,
      draft: false,
      html_url: "https://github.com/AashishH15/Lexicon/releases/tag/v0.11.0-beta.10",
      assets: [
        {
          name: "Lexicon_0.11.0-beta.10_x64-setup.exe",
          download_count: 10,
          browser_download_url:
            "https://github.com/AashishH15/Lexicon/releases/download/v0.11.0-beta.10/Lexicon_0.11.0-beta.10_x64-setup.exe",
        },
        {
          name: "Lexicon_0.11.0-beta.10_aarch64.dmg",
          download_count: 10,
          browser_download_url:
            "https://github.com/AashishH15/Lexicon/releases/download/v0.11.0-beta.10/Lexicon_0.11.0-beta.10_aarch64.dmg",
        },
      ],
    };

    for (const c of cases) {
      const context = await browser.newContext({
        viewport: c.viewport,
        userAgent: c.ua,
      });
      await context.addInitScript((points) => {
        Object.defineProperty(navigator, "maxTouchPoints", {
          configurable: true,
          get: () => points,
        });
      }, c.maxTouchPoints);
      const page = await context.newPage();
      await page.route("https://fonts.googleapis.com/**", (route) => route.abort());
      await page.route("https://api.github.com/**", (route) => {
        if (route.request().url().endsWith("/releases/latest")) {
          return route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify(latestMock),
          });
        }
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify([beta10Mock, latestMock]),
        });
      });

      await page.goto(`${websiteServer.url}/index.html`, { waitUntil: "networkidle" });

      if (c.expectMobileCta) {
        await expect(page.locator("#primary-download-text"), c.name).toHaveText(
          "View desktop downloads",
        );
        await expect(page.locator("#primary-beta-badge"), c.name).toBeHidden();
        await expect(page.locator("#primary-download-btn"), c.name).toHaveAttribute(
          "href",
          "#platform-toggle",
        );
        await expect(page.locator(".hero-mobile-note"), c.name).toBeVisible();
        await expect(page.locator(".hero-mobile-note"), c.name).toHaveText(
          "On a phone or tablet? Grab Lexicon on a computer.",
        );
      } else {
        await expect(page.locator("#primary-download-text"), c.name).toHaveText(
          "Download for Windows (x64)",
        );
        await expect(page.locator("#primary-beta-badge"), c.name).toBeVisible();
        await expect(page.locator("#primary-download-btn"), c.name).toHaveAttribute(
          "href",
          beta10Mock.assets[0].browser_download_url,
        );
        await expect(page.locator(".hero-mobile-note"), c.name).toBeHidden();
      }
      await context.close();
    }
  });

  test("tapping View desktop downloads keeps platform menu clear of navbar on phones", async ({
    browser,
    websiteServer,
  }) => {
    const profiles = [
      {
        name: "iPhone 13",
        viewport: { width: 390, height: 664 },
        ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 15_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Mobile/15E148 Safari/604.1",
      },
      {
        name: "Pixel 5",
        viewport: { width: 393, height: 727 },
        ua: "Mozilla/5.0 (Linux; Android 11; Pixel 5) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/160.0.0.0 Mobile Safari/537.36",
      },
      {
        name: "Galaxy S9+",
        viewport: { width: 320, height: 658 },
        ua: "Mozilla/5.0 (Linux; Android 8.0.0; SM-G965U Build/R16NW) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/160.0.0.0 Mobile Safari/537.36",
      },
      {
        name: "390x844",
        viewport: { width: 390, height: 844 },
        ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 15_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Mobile/15E148 Safari/604.1",
      },
      {
        name: "320x640",
        viewport: { width: 320, height: 640 },
        ua: "Mozilla/5.0 (Linux; Android 8.0.0; SM-G965U Build/R16NW) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/160.0.0.0 Mobile Safari/537.36",
      },
      {
        name: "Landscape 844x390",
        viewport: { width: 844, height: 390 },
        ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 15_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Mobile/15E148 Safari/604.1",
      },
    ];

    for (const p of profiles) {
      const context = await browser.newContext({
        viewport: p.viewport,
        isMobile: true,
        hasTouch: true,
        userAgent: p.ua,
      });
      const page = await context.newPage();
      await page.route("https://api.github.com/**", (route) => route.abort());
      await page.route("https://fonts.googleapis.com/**", (route) => route.abort());

      await page.goto(`${websiteServer.url}/index.html`, { waitUntil: "networkidle" });
      await page.click("#primary-download-btn");
      await page.waitForTimeout(700);

      const geom = await page.evaluate(() => {
        const m = document.getElementById("platform-menu")!.getBoundingClientRect();
        const nav = document.getElementById("navbar")!.getBoundingClientRect();
        return {
          active: document.getElementById("platform-menu")!.classList.contains("active"),
          top: Math.round(m.top),
          bottom: Math.round(m.bottom),
          navBottom: Math.round(nav.bottom),
          innerHeight: window.innerHeight,
        };
      });

      expect(geom.active, p.name).toBe(true);
      expect(geom.top, `${p.name} menu top vs navbar`).toBeGreaterThanOrEqual(geom.navBottom);
      expect(geom.bottom, `${p.name} menu bottom vs viewport`).toBeLessThanOrEqual(geom.innerHeight);
      await context.close();
    }
  });

  test("platform dropdown fits viewport with ARIA attributes and closes on Escape", async ({
    page,
    websiteServer,
  }) => {
    await page.route("https://api.github.com/**", (route) => route.abort());
    await page.route("https://fonts.googleapis.com/**", (route) =>
      route.abort(),
    );

    for (const vp of [
      { width: 1366, height: 768 },
      { width: 1440, height: 900 },
    ]) {
      await page.setViewportSize(vp);
      await page.goto(`${websiteServer.url}/index.html`, { waitUntil: "networkidle" });

      const toggle = page.locator("#platform-toggle");
      const menu = page.locator("#platform-menu");
      await expect(toggle).toHaveAttribute("aria-expanded", "false");
      await expect(toggle).toHaveAttribute("aria-controls", "platform-menu");
      await expect(toggle).not.toHaveAttribute("aria-haspopup", /.+/);
      await expect(menu).not.toHaveAttribute("role", /.+/);

      await toggle.click();
      await expect(toggle).toHaveAttribute("aria-expanded", "true");
      await expect(menu).toHaveClass(/\bactive\b/);

      const items = menu.locator("a.platform-item");
      await expect(items).toHaveCount(7);

      const layout = await page.evaluate(() => {
        const menuEl = document.getElementById("platform-menu")!;
        const rect = menuEl.getBoundingClientRect();
        const itemRects = Array.from(menuEl.querySelectorAll("a.platform-item")).map((el) => {
          const r = el.getBoundingClientRect();
          return {
            id: el.id,
            top: Math.round(r.top),
            bottom: Math.round(r.bottom),
            left: Math.round(r.left),
            right: Math.round(r.right),
          };
        });
        return {
          menuTop: Math.round(rect.top),
          menuBottom: Math.round(rect.bottom),
          menuLeft: Math.round(rect.left),
          menuRight: Math.round(rect.right),
          innerWidth: window.innerWidth,
          innerHeight: window.innerHeight,
          scrollWidth: document.documentElement.scrollWidth,
          itemRects,
        };
      });

      expect(layout.menuTop, `${vp.width}x${vp.height} menuTop`).toBeGreaterThanOrEqual(0);
      expect(layout.menuBottom, `${vp.width}x${vp.height} menuBottom`).toBeLessThanOrEqual(layout.innerHeight);
      expect(layout.menuLeft, `${vp.width}x${vp.height} menuLeft`).toBeGreaterThanOrEqual(0);
      expect(layout.menuRight, `${vp.width}x${vp.height} menuRight`).toBeLessThanOrEqual(layout.innerWidth);
      expect(layout.scrollWidth, `${vp.width}x${vp.height} overflow`).toBeLessThanOrEqual(layout.innerWidth);
      for (const item of layout.itemRects) {
        expect(item.top, `${vp.width}x${vp.height} ${item.id} top`).toBeGreaterThanOrEqual(layout.menuTop - 1);
        expect(item.bottom, `${vp.width}x${vp.height} ${item.id} bottom`).toBeLessThanOrEqual(layout.innerHeight);
      }

      await page.keyboard.press("Escape");
      await expect(toggle).toHaveAttribute("aria-expanded", "false");
      await expect(menu).not.toHaveClass(/\bactive\b/);
      await expect(toggle).toBeFocused();
    }

    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto(`${websiteServer.url}/index.html`, { waitUntil: "networkidle" });
    await page.click("#platform-toggle");
    const mobileMenu = await page.evaluate(() => {
      const m = document.getElementById("platform-menu")!.getBoundingClientRect();
      const nav = document.getElementById("navbar")!.getBoundingClientRect();
      return {
        top: Math.round(m.top),
        bottom: Math.round(m.bottom),
        navBottom: Math.round(nav.bottom),
        innerHeight: window.innerHeight,
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      };
    });
    expect(mobileMenu.top).toBeGreaterThanOrEqual(mobileMenu.navBottom);
    expect(mobileMenu.bottom).toBeLessThanOrEqual(mobileMenu.innerHeight);
    expect(mobileMenu.scrollWidth).toBeLessThanOrEqual(mobileMenu.innerWidth);
  });

  test("gives hero preview link an accessible name and skips hero video fetch under reduced motion or Save-Data", async ({
    browser,
    websiteServer,
  }) => {
    for (const mode of ["reduced", "saveData"] as const) {
      const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        reducedMotion: mode === "reduced" ? "reduce" : "no-preference",
      });
      if (mode === "saveData") {
        await context.addInitScript(() => {
          Object.defineProperty(navigator, "connection", {
            configurable: true,
            get: () => ({ saveData: true, effectiveType: "2g" }),
          });
        });
      }
      const page = await context.newPage();
      const videoRequests: string[] = [];
      page.on("request", (req) => {
        if (/Lexicon-demo\.(webm|mp4)/.test(req.url())) {
          videoRequests.push(req.url());
        }
      });
      await page.route("https://api.github.com/**", (route) => route.abort());
      await page.route("https://fonts.googleapis.com/**", (route) =>
        route.abort(),
      );

      await page.goto(`${websiteServer.url}/index.html`, { waitUntil: "networkidle" });
      await page.waitForTimeout(300);

      await expect(page.locator("a.faux-window-body"), mode).toHaveAttribute(
        "aria-label",
        "Watch the Lexicon product launch video on YouTube",
      );
      const videoState = await page.evaluate(() => {
        const video = document.querySelector(".faux-window-body video") as HTMLVideoElement | null;
        return video
          ? {
              autoplay: video.hasAttribute("autoplay"),
              paused: video.paused,
              preload: video.getAttribute("preload"),
            }
          : null;
      });
      expect(videoState, mode).toEqual({
        autoplay: false,
        paused: true,
        preload: "none",
      });
      expect(videoRequests, mode).toEqual([]);

      await context.close();
    }
  });

  test("opens native gallery lightbox on mobile and ensures 24px footer tap targets", async ({
    page,
    websiteServer,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.route("https://api.github.com/**", (route) => route.abort());
    await page.route("https://fonts.googleapis.com/**", (route) =>
      route.abort(),
    );

    await page.goto(`${websiteServer.url}/index.html`, { waitUntil: "networkidle" });

    const zoomBtn = page.locator("#gallery-zoom-btn");
    const dialog = page.locator("#gallery-lightbox");
    await expect(zoomBtn).toBeVisible();
    await page.locator("#gallery-tab-themes").click();
    await zoomBtn.click();
    await expect(dialog).toHaveAttribute("open", "");
    await expect(page.locator("#gallery-lightbox-img")).toHaveAttribute(
      "src",
      /gallery-themes-export\.webp/,
    );
    await expect(page.locator("#gallery-lightbox-caption")).toContainText("Dark Slate");
    await page.locator("#gallery-lightbox-close").click();
    await expect(dialog).not.toHaveAttribute("open", "");

    const minFooterHeight = await page.evaluate(() =>
      Math.min(
        ...Array.from(document.querySelectorAll(".footer-links a")).map(
          (el) => el.getBoundingClientRect().height,
        ),
      ),
    );
    expect(minFooterHeight).toBeGreaterThanOrEqual(24);
    const toggleHeight = await page.locator("#platform-toggle").evaluate((el) => el.getBoundingClientRect().height);
    expect(toggleHeight).toBeGreaterThanOrEqual(28);
    const minExtBtnHeight = await page.evaluate(() =>
      Math.min(
        ...Array.from(document.querySelectorAll("#dl-extension-chrome, #dl-extension-firefox")).map(
          (el) => el.getBoundingClientRect().height,
        ),
      ),
    );
    expect(minExtBtnHeight).toBeGreaterThanOrEqual(28);

    await page.setViewportSize({ width: 1440, height: 900 });
    const minDesktopFooterHeight = await page.evaluate(() =>
      Math.min(
        ...Array.from(document.querySelectorAll(".footer-links a")).map(
          (el) => el.getBoundingClientRect().height,
        ),
      ),
    );
    expect(minDesktopFooterHeight).toBeGreaterThanOrEqual(24);
  });

  test("shows OS-aware pre-click install note, asset-specific post-click callout, and opens deep-linked support accordions", async ({
    browser,
    websiteServer,
  }) => {
    const beta10Mock = {
      tag_name: "v0.11.0-beta.10",
      prerelease: true,
      draft: false,
      html_url: "https://github.com/AashishH15/Lexicon/releases/tag/v0.11.0-beta.10",
      assets: [
        {
          name: "Lexicon_0.11.0-beta.10_x64-setup.exe",
          size: 300_000_000,
          download_count: 10,
          browser_download_url:
            "https://github.com/AashishH15/Lexicon/releases/download/v0.11.0-beta.10/Lexicon_0.11.0-beta.10_x64-setup.exe",
        },
        {
          name: "Lexicon_0.11.0-beta.10_aarch64.dmg",
          size: 347_000_000,
          download_count: 10,
          browser_download_url:
            "https://github.com/AashishH15/Lexicon/releases/download/v0.11.0-beta.10/Lexicon_0.11.0-beta.10_aarch64.dmg",
        },
      ],
    };
    const stableMock = {
      tag_name: "v0.10.3",
      prerelease: false,
      draft: false,
      html_url: "https://github.com/AashishH15/Lexicon/releases/tag/v0.10.3",
      assets: [],
    };

    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/160.0.0.0 Safari/537.36",
    });
    const page = await context.newPage();
    await page.route("https://fonts.googleapis.com/**", (route) => route.abort());
    await page.route("https://api.github.com/**", (route) => {
      if (route.request().url().endsWith("/releases/latest")) {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(stableMock),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify([beta10Mock, stableMock]),
      });
    });
    // Intercept actual GitHub file navigation so clicking installers stays on the page.
    await page.route("https://github.com/**", (route) => route.abort());

    await page.goto(`${websiteServer.url}/index.html`, { waitUntil: "networkidle" });

    // 1. Pre-click inline Windows note visible before download
    const note = page.locator("#hero-install-note");
    await expect(note).toBeVisible();
    await expect(note).toContainText("Windows protected your PC");
    await expect(page.locator("#hero-install-note-link")).toHaveAttribute("href", "#support-windows");

    // 2. Clicking a macOS menu item shows macOS callout with clicked filename/size (not Windows)
    await page.click("#platform-toggle");
    await page.evaluate(() => {
      document.getElementById("dl-mac-arm64")!.addEventListener("click", (e) => e.preventDefault(), { once: true });
    });
    await page.click("#dl-mac-arm64");
    const callout = page.locator("#download-started-callout");
    await expect(callout).toBeVisible();
    await expect(page.locator("#download-started-file")).toContainText("Lexicon_0.11.0-beta.10_aarch64.dmg");
    await expect(page.locator("#download-started-file")).toContainText("MB");
    await expect(page.locator("#download-started-tip-text")).toContainText("Gatekeeper");
    await expect(page.locator("#download-started-link")).toHaveAttribute("href", "#support-macos");

    // 3. Clicking the deep link opens the matching accordion
    await page.click("#download-started-link");
    await expect(page.locator("#support-macos")).toHaveClass(/\bis-open\b/);
    await expect(page.locator("#support-windows")).not.toHaveClass(/\bis-open\b/);

    // 4. Dismiss button hides the callout cleanly
    await page.click("#download-started-close");
    await expect(callout).toBeHidden();

    // 5. Direct hash load opens #support-windows automatically
    await page.goto(`${websiteServer.url}/index.html#support-windows`, { waitUntil: "networkidle" });
    await expect(page.locator("#support-windows")).toHaveClass(/\bis-open\b/);
    await expect(page.locator("#support-macos")).not.toHaveClass(/\bis-open\b/);

    await context.close();
  });

  test("hides pre-click install note on phones and tablets", async ({
    browser,
    websiteServer,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 834, height: 1194 },
      userAgent:
        "Mozilla/5.0 (iPad; CPU OS 12_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Mobile/15E148 Safari/604.1",
    });
    const page = await context.newPage();
    await page.route("https://api.github.com/**", (route) => route.abort());
    await page.route("https://fonts.googleapis.com/**", (route) => route.abort());

    await page.goto(`${websiteServer.url}/index.html`, { waitUntil: "networkidle" });
    await expect(page.locator("#hero-install-note")).toBeHidden();
    await context.close();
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
      await expect(chromeBtn).not.toHaveAttribute("aria-disabled", /.+/);
      await expect(chromeBtn).not.toHaveClass(/\bis-store-pending\b/);
      await expect(chromeBtn).toHaveAttribute(
        "href",
        "https://chromewebstore.google.com/detail/lexicon/mpobgieneiepladgdcdmjneggffjaoai",
      );
      await expect(chromeBtn.locator(".extension-dl-tag")).toBeHidden();
      await expect(chromeBtn.locator(".extension-dl-tag")).toHaveText("Chrome Web Store");
      await expect(firefoxBtn).not.toHaveAttribute("aria-disabled", /.+/);
      await expect(firefoxBtn).not.toHaveClass(/\bis-store-pending\b/);
      await expect(firefoxBtn).toHaveAttribute(
        "href",
        "https://addons.mozilla.org/en-US/firefox/addon/lexicon-writer/",
      );
      await expect(firefoxBtn.locator(".extension-dl-tag")).toBeHidden();
      await expect(firefoxBtn.locator(".extension-dl-tag")).toHaveText("Firefox Add-ons");
      await expect(page.locator("#extension-store-review-note")).toBeHidden();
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
