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

  test("shows the benchmark last-updated date", async ({
    page,
    websiteServer,
  }) => {
    await page.route("https://fonts.googleapis.com/**", (route) =>
      route.abort(),
    );

    await page.goto(`${websiteServer.url}/benchmark.html`);

    const lastUpdated = page.locator("#benchmark-last-updated");
    await expect(lastUpdated).toHaveAttribute("datetime", "2026-09-08");
    await expect(lastUpdated).toHaveText("September 8, 2026");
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
});
