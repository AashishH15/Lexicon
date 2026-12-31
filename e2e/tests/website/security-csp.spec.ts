import fs from "node:fs";
import path from "node:path";
import { WEBSITE_DIR } from "../../fixtures/servers";
import { expect, test } from "../../fixtures/website";

const PAGES = ["index.html", "benchmark.html", "privacy.html", "terms.html"];

function readGlobalCspFromHeaders(): string {
  const headersPath = path.join(WEBSITE_DIR, "_headers");
  const lines = fs.readFileSync(headersPath, "utf8").split(/\r?\n/);
  let inGlobalBlock = false;
  for (const line of lines) {
    if (line.trim() === "/*") {
      inGlobalBlock = true;
      continue;
    }
    if (inGlobalBlock && line.length > 0 && !/^\s/.test(line)) {
      break;
    }
    if (inGlobalBlock) {
      const match = line.match(/^\s*Content-Security-Policy:\s*(.+)\s*$/i);
      if (match) return match[1].trim();
    }
  }
  throw new Error("Content-Security-Policy header not found under /* in website/_headers");
}

function parseDirectives(csp: string): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const rawPart of csp.split(";")) {
    const part = rawPart.trim();
    if (!part) continue;
    const [name, ...values] = part.split(/\s+/);
    map.set(name.toLowerCase(), values);
  }
  return map;
}

async function setupCspAndStubs(
  page: import("@playwright/test").Page,
  websiteOrigin: string,
  csp: string,
  githubMocks?: {
    latest?: unknown;
    releases?: unknown;
    repo?: unknown;
  },
) {
  const violations: Array<{
    violatedDirective: string;
    effectiveDirective: string;
    blockedURI: string;
    sourceFile: string;
    lineNumber: number;
  }> = [];
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];

  await page.addInitScript(() => {
    (window as unknown as Record<string, unknown>).__cspViolations = [];
    document.addEventListener("securitypolicyviolation", (event) => {
      (
        (window as unknown as Record<string, unknown>).__cspViolations as Array<unknown>
      ).push({
        violatedDirective: event.violatedDirective,
        effectiveDirective: event.effectiveDirective,
        blockedURI: event.blockedURI,
        sourceFile: event.sourceFile,
        lineNumber: event.lineNumber,
      });
    });
  });

  page.on("pageerror", (err) => pageErrors.push(err.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });

  await page.route(`${websiteOrigin}/**`, async (route) => {
    const reqUrl = new URL(route.request().url());
    if (reqUrl.pathname === "/" || reqUrl.pathname.endsWith(".html")) {
      const response = await route.fetch();
      const headers = {
        ...response.headers(),
        "content-security-policy": csp,
      };
      await route.fulfill({ response, headers });
      return;
    }
    await route.continue();
  });

  await page.route("https://fonts.googleapis.com/**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "text/css; charset=utf-8",
      body: "",
    }),
  );

  await page.route("https://api.github.com/**", (route) => {
    const url = route.request().url();
    const pathname = new URL(url).pathname;
    if (pathname.endsWith("/releases/latest")) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(
          githubMocks?.latest ?? {
            tag_name: "v0.10.3",
            html_url: "https://github.com/AashishH15/Lexicon/releases/tag/v0.10.3",
            assets: [],
          },
        ),
      });
    }
    if (pathname.endsWith("/releases")) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(githubMocks?.releases ?? []),
      });
    }
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(githubMocks?.repo ?? { stargazers_count: 123 }),
    });
  });

  return {
    async collect() {
      const pageViolations = await page.evaluate(
        () =>
          ((window as unknown as Record<string, unknown>).__cspViolations as typeof violations) ??
          [],
      );
      violations.push(...pageViolations);
      return { violations, pageErrors, consoleErrors };
    },
  };
}

test.describe("Website CSP & Hardening", () => {
  test("website/_headers declares a strict CSP under /*", () => {
    const csp = readGlobalCspFromHeaders();
    const directives = parseDirectives(csp);

    expect(directives.get("default-src")).toEqual(["'self'"]);
    expect(directives.get("script-src")).toEqual([
      "'self'",
      "https://static.cloudflareinsights.com",
    ]);
    expect(directives.get("style-src")).toEqual([
      "'self'",
      "'unsafe-inline'",
      "https://fonts.googleapis.com",
    ]);
    expect(directives.get("font-src")).toEqual([
      "'self'",
      "https://fonts.gstatic.com",
    ]);
    expect(directives.get("img-src")).toEqual(["'self'", "data:"]);
    expect(directives.get("media-src")).toEqual(["'self'"]);
    expect(directives.get("connect-src")).toEqual([
      "'self'",
      "https://api.github.com",
      "https://cloudflareinsights.com",
    ]);
    expect(directives.get("object-src")).toEqual(["'none'"]);
    expect(directives.get("base-uri")).toEqual(["'self'"]);
    expect(directives.get("form-action")).toEqual(["'self'"]);
    expect(directives.get("frame-ancestors")).toEqual(["'none'"]);
    expect(directives.has("upgrade-insecure-requests")).toBe(true);
    expect(csp).not.toContain("unpkg");
  });

  for (const file of PAGES) {
    test(`loads ${file} with zero CSP violations, page errors, or console errors`, async ({
      page,
      websiteServer,
    }) => {
      const csp = readGlobalCspFromHeaders();
      const monitor = await setupCspAndStubs(page, websiteServer.url, csp);

      const response = await page.goto(`${websiteServer.url}/${file}`, {
        waitUntil: "networkidle",
      });
      expect(response?.status()).toBe(200);
      expect(response?.headers()["content-security-policy"]).toBe(csp);

      if (file === "index.html") {
        const lenisType = await page.evaluate(() => typeof (window as unknown as { Lenis?: unknown }).Lenis);
        expect(lenisType).toBe("function");
      }

      const { violations, pageErrors, consoleErrors } = await monitor.collect();
      expect(violations).toEqual([]);
      expect(pageErrors).toEqual([]);
      expect(consoleErrors).toEqual([]);
    });
  }

  test("index.html validates GitHub Releases URLs and falls back on unsafe URLs", async ({
    page,
    websiteServer,
  }) => {
    const csp = readGlobalCspFromHeaders();
    const validWinX64 =
      "https://github.com/AashishH15/Lexicon/releases/download/v0.10.3/Lexicon_0.10.3_x64-setup.exe";
    const validLinuxFlatpak =
      "https://github.com/AashishH15/Lexicon/releases/download/v0.10.3/Lexicon_0.10.3_x86_64.flatpak";
    const validChromeExt =
      "https://github.com/AashishH15/Lexicon/releases/download/v0.11.0-beta.1/lexicon-chrome-0.11.0-beta.1.zip";
    const chromeStoreUrl =
      "https://chromewebstore.google.com/detail/mpobgieneiepladgdcdmjneggffjaoai";
    const firefoxStoreUrl =
      "https://addons.mozilla.org/en-US/firefox/addon/lexicon-writer/";
    const fallbackLatest = "https://github.com/AashishH15/Lexicon/releases/latest";

    const latestRelease = {
      tag_name: "v0.10.3",
      html_url: "https://github.com/AashishH15/Lexicon/releases/tag/v0.10.3",
      assets: [
        { name: "Lexicon_0.10.3_x64-setup.exe", download_count: 10, browser_download_url: validWinX64 },
        { name: "Lexicon_0.10.3_arm64-setup.exe", download_count: 5, browser_download_url: "javascript:alert(1)" },
        {
          name: "Lexicon_0.10.3_x86-setup.exe",
          download_count: 5,
          browser_download_url:
            "https://github.com.evil.example/AashishH15/Lexicon/releases/download/v0.10.3/Lexicon_0.10.3_x86-setup.exe",
        },
        {
          name: "Lexicon_0.10.3_aarch64.dmg",
          download_count: 5,
          browser_download_url:
            "https://github.com/other/Lexicon/releases/download/v0.10.3/Lexicon_0.10.3_aarch64.dmg",
        },
        {
          name: "Lexicon_0.10.3_x64.dmg",
          download_count: 5,
          browser_download_url:
            "https://objects.githubusercontent.com/github-production-release-asset/1/Lexicon_0.10.3_x64.dmg",
        },
        {
          name: "Lexicon_0.10.3_x86_64.flatpak",
          download_count: 5,
          browser_download_url: validLinuxFlatpak,
        },
      ],
    };

    const betaExtRelease = {
      tag_name: "v0.11.0-beta.1",
      prerelease: true,
      draft: false,
      html_url: "https://github.com/AashishH15/Lexicon/releases/tag/v0.11.0-beta.1",
      assets: [
        {
          name: "lexicon-chrome-0.11.0-beta.1-cws.zip",
          download_count: 1,
          browser_download_url:
            "https://github.com/AashishH15/Lexicon/releases/download/v0.11.0-beta.1/lexicon-chrome-0.11.0-beta.1-cws.zip",
        },
        { name: "lexicon-chrome-0.11.0-beta.1.zip", download_count: 2, browser_download_url: validChromeExt },
        {
          name: "lexicon-firefox-0.11.0-beta.1.zip",
          download_count: 2,
          browser_download_url: "javascript:alert(2)",
        },
      ],
    };

    const monitor = await setupCspAndStubs(page, websiteServer.url, csp, {
      latest: latestRelease,
      releases: [betaExtRelease, latestRelease],
      repo: { stargazers_count: 42 },
    });

    await page.goto(`${websiteServer.url}/index.html`, { waitUntil: "networkidle" });

    await expect(page.locator("#dl-win-x64")).toHaveAttribute("href", validWinX64);
    await expect(page.locator("#dl-win-arm64")).toHaveAttribute("href", fallbackLatest);
    await expect(page.locator("#dl-win-x86")).toHaveAttribute("href", fallbackLatest);
    await expect(page.locator("#dl-mac-arm64")).toHaveAttribute("href", fallbackLatest);
    await expect(page.locator("#dl-mac-x64")).toHaveAttribute("href", fallbackLatest);
    await expect(page.locator("#dl-linux-flatpak")).toHaveAttribute("href", validLinuxFlatpak);
    await expect(page.locator("#dl-linux-flatpak-beta")).toBeHidden();
    const chromeBtn = page.locator("#dl-extension-chrome");
    await expect(chromeBtn).toHaveAttribute("aria-disabled", "true");
    await expect(chromeBtn).toHaveAttribute("tabindex", "-1");
    await expect(chromeBtn).toHaveAttribute("data-store-url", chromeStoreUrl);
    await expect(chromeBtn).not.toHaveAttribute("href", /.+/);
    await expect(chromeBtn).toHaveClass(/\bis-store-pending\b/);
    await expect(chromeBtn).not.toHaveClass(/\bbtn-primary-cta\b/);
    await expect(chromeBtn.locator(".extension-dl-tag")).toHaveText(
      "Chrome Web Store · In review",
    );
    await expect(chromeBtn.locator(".extension-dl-tag")).toBeVisible();

    const firefoxBtn = page.locator("#dl-extension-firefox");
    await expect(firefoxBtn).toHaveAttribute("aria-disabled", "true");
    await expect(firefoxBtn).toHaveAttribute("tabindex", "-1");
    await expect(firefoxBtn).toHaveAttribute("data-store-url", firefoxStoreUrl);
    await expect(firefoxBtn).not.toHaveAttribute("href", /.+/);
    await expect(firefoxBtn).toHaveClass(/\bis-store-pending\b/);
    await expect(firefoxBtn).not.toHaveClass(/\bbtn-primary-cta\b/);
    await expect(firefoxBtn.locator(".extension-dl-tag")).toHaveText(
      "Firefox Add-ons · In review",
    );
    await expect(firefoxBtn.locator(".extension-dl-tag")).toBeVisible();
    await expect(page.locator("#extension-store-review-note")).toBeVisible();
    await expect(page.locator("#extension-github-release-tag")).toHaveText("v0.11.0-beta.1");
    await expect(page.locator("#dl-extension-chrome-github")).toHaveAttribute("href", validChromeExt);
    await expect(page.locator("#dl-extension-firefox-github")).toHaveAttribute(
      "href",
      "https://github.com/AashishH15/Lexicon/releases",
    );
    await expect(page.locator("#extension-manual-install")).toBeVisible();
    await expect(page.locator("#release-version")).toHaveText("Latest version: v0.10.3");
    await expect(page.locator("#release-beta-badge")).toBeHidden();
    await expect(page.locator("#primary-beta-badge")).toBeHidden();
    await expect(page.locator("#beta-release-note")).toBeHidden();
    await expect(page.locator("#github-stars-count")).toHaveText("42");

    const { violations, pageErrors, consoleErrors } = await monitor.collect();
    expect(violations).toEqual([]);
    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("index.html promotes the highest published desktop beta as primary and reverts once stable catches up", async ({
    page,
    websiteServer,
  }) => {
    const csp = readGlobalCspFromHeaders();
    const fallbackLatest = "https://github.com/AashishH15/Lexicon/releases/latest";
    const beta10Win =
      "https://github.com/AashishH15/Lexicon/releases/download/v0.11.0-beta.10/Lexicon_0.11.0-beta.10_x64-setup.exe";
    const beta10Flatpak =
      "https://github.com/AashishH15/Lexicon/releases/download/v0.11.0-beta.10/Lexicon_0.11.0-beta.10_x86_64.flatpak";
    const releasesWithNewerBeta = [
      {
        tag_name: "v0.12.0-beta.1",
        prerelease: true,
        draft: true,
        html_url: "https://github.com/AashishH15/Lexicon/releases/tag/v0.12.0-beta.1",
        assets: [
          {
            name: "Lexicon_0.12.0-beta.1_x64-setup.exe",
            download_count: 1,
            browser_download_url:
              "https://github.com/AashishH15/Lexicon/releases/download/v0.12.0-beta.1/Lexicon_0.12.0-beta.1_x64-setup.exe",
          },
        ],
      },
      {
        tag_name: "v0.11.0-beta.9",
        prerelease: true,
        draft: false,
        html_url: "https://github.com/AashishH15/Lexicon/releases/tag/v0.11.0-beta.9",
        assets: [
          {
            name: "Lexicon_0.11.0-beta.9_x64-setup.exe",
            download_count: 2,
            browser_download_url:
              "https://github.com/AashishH15/Lexicon/releases/download/v0.11.0-beta.9/Lexicon_0.11.0-beta.9_x64-setup.exe",
          },
        ],
      },
      {
        tag_name: "v0.11.0-beta.10",
        prerelease: true,
        draft: false,
        html_url: "https://evil.example/Lexicon/releases/tag/v0.11.0-beta.10",
        assets: [
          {
            name: "Lexicon_0.11.0-beta.10_x64-setup.exe",
            download_count: 5,
            browser_download_url: beta10Win,
          },
          {
            name: "Lexicon_0.11.0-beta.10_x86_64.flatpak",
            download_count: 5,
            browser_download_url: beta10Flatpak,
          },
          {
            name: "Lexicon_0.11.0-beta.10_x64.dmg",
            download_count: 1,
            browser_download_url: "https://evil.example/Lexicon_0.11.0-beta.10_x64.dmg",
          },
        ],
      },
      {
        tag_name: "v0.10.3",
        prerelease: false,
        draft: false,
        html_url: "https://github.com/AashishH15/Lexicon/releases/tag/v0.10.3",
        assets: [
          {
            name: "Lexicon_0.10.3_x64-setup.exe",
            download_count: 10,
            browser_download_url:
              "https://github.com/AashishH15/Lexicon/releases/download/v0.10.3/Lexicon_0.10.3_x64-setup.exe",
          },
        ],
      },
    ];

    const monitor = await setupCspAndStubs(page, websiteServer.url, csp, {
      latest: releasesWithNewerBeta[3],
      releases: releasesWithNewerBeta,
      repo: { stargazers_count: 50 },
    });

    await page.goto(`${websiteServer.url}/index.html`, { waitUntil: "networkidle" });
    await expect(page.locator("#release-version")).toHaveText("Pre-release: v0.11.0-beta.10");
    await expect(page.locator("#release-beta-badge")).toBeVisible();
    await expect(page.locator("#release-beta-badge")).toHaveText("Beta");
    await expect(page.locator("#primary-beta-badge")).toBeVisible();
    await expect(page.locator("#primary-beta-badge")).toHaveText("Beta");
    await expect(page.locator("#dl-win-x64")).toHaveAttribute("href", beta10Win);
    await expect(page.locator("#dl-mac-x64")).toHaveAttribute("href", fallbackLatest);
    await expect(page.locator("#dl-linux-flatpak")).toHaveAttribute("href", beta10Flatpak);
    await page.click("#platform-toggle");
    await expect(page.locator("#dl-linux-flatpak-beta")).toBeVisible();
    await expect(page.locator("#beta-release-note")).toBeVisible();
    await expect(page.locator("#beta-release-link")).toHaveText("v0.10.3");
    await expect(page.locator("#beta-release-link")).toHaveAttribute(
      "href",
      "https://github.com/AashishH15/Lexicon/releases/tag/v0.10.3",
    );

    await page.route("https://api.github.com/**", (route) => {
      const url = route.request().url();
      const pathname = new URL(url).pathname;
      if (pathname.endsWith("/releases/latest")) {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            tag_name: "v0.11.0",
            prerelease: false,
            draft: false,
            html_url: "https://github.com/AashishH15/Lexicon/releases/tag/v0.11.0",
            assets: [
              {
                name: "Lexicon_0.11.0_x86_64.flatpak",
                download_count: 5,
                browser_download_url:
                  "https://github.com/AashishH15/Lexicon/releases/download/v0.11.0/Lexicon_0.11.0_x86_64.flatpak",
              },
            ],
          }),
        });
      }
      if (pathname.endsWith("/releases")) {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify([
            {
              tag_name: "v0.11.0",
              prerelease: false,
              draft: false,
              html_url: "https://github.com/AashishH15/Lexicon/releases/tag/v0.11.0",
              assets: [],
            },
            releasesWithNewerBeta[2],
          ]),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ stargazers_count: 50 }),
      });
    });

    await page.goto(`${websiteServer.url}/index.html`, { waitUntil: "networkidle" });
    await expect(page.locator("#release-version")).toHaveText("Latest version: v0.11.0");
    await expect(page.locator("#release-beta-badge")).toBeHidden();
    await expect(page.locator("#primary-beta-badge")).toBeHidden();
    await expect(page.locator("#beta-release-note")).toBeHidden();
    await expect(page.locator("#dl-linux-flatpak-beta")).toBeHidden();

    const { violations, pageErrors, consoleErrors } = await monitor.collect();
    expect(violations).toEqual([]);
    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("index.html resolves Flatpak to newest pre-release with Beta badge when stable lacks it", async ({
    page,
    websiteServer,
  }) => {
    const csp = readGlobalCspFromHeaders();
    const beta10Flatpak =
      "https://github.com/AashishH15/Lexicon/releases/download/v0.11.0-beta.10/Lexicon_0.11.0-beta.10_x86_64.flatpak";
    const beta9Flatpak =
      "https://github.com/AashishH15/Lexicon/releases/download/v0.11.0-beta.9/Lexicon_0.11.0-beta.9_x86_64.flatpak";
    const releases = [
      {
        tag_name: "v0.12.0-beta.1",
        prerelease: true,
        draft: true,
        html_url: "https://github.com/AashishH15/Lexicon/releases/tag/v0.12.0-beta.1",
        assets: [
          {
            name: "Lexicon_0.12.0-beta.1_x86_64.flatpak",
            download_count: 1,
            browser_download_url:
              "https://github.com/AashishH15/Lexicon/releases/download/v0.12.0-beta.1/Lexicon_0.12.0-beta.1_x86_64.flatpak",
          },
        ],
      },
      {
        tag_name: "v0.11.0-beta.9",
        prerelease: true,
        draft: false,
        html_url: "https://github.com/AashishH15/Lexicon/releases/tag/v0.11.0-beta.9",
        assets: [
          { name: "Lexicon_0.11.0-beta.9_x86_64.flatpak", download_count: 2, browser_download_url: beta9Flatpak },
        ],
      },
      {
        tag_name: "v0.11.0-beta.10",
        prerelease: true,
        draft: false,
        html_url: "https://github.com/AashishH15/Lexicon/releases/tag/v0.11.0-beta.10",
        assets: [
          { name: "Lexicon_0.11.0-beta.10_x86_64.flatpak", download_count: 4, browser_download_url: beta10Flatpak },
          {
            name: "lexicon-chrome-0.1.0.zip",
            download_count: 3,
            browser_download_url:
              "https://github.com/AashishH15/Lexicon/releases/download/v0.11.0-beta.10/lexicon-chrome-0.1.0.zip",
          },
          {
            name: "lexicon-firefox-0.1.0.xpi",
            download_count: 3,
            browser_download_url:
              "https://github.com/AashishH15/Lexicon/releases/download/v0.11.0-beta.10/lexicon-firefox-0.1.0.xpi",
          },
        ],
      },
      {
        tag_name: "v0.10.3",
        prerelease: false,
        draft: false,
        html_url: "https://github.com/AashishH15/Lexicon/releases/tag/v0.10.3",
        assets: [
          {
            name: "Lexicon_0.10.3_amd64.deb",
            download_count: 20,
            browser_download_url:
              "https://github.com/AashishH15/Lexicon/releases/download/v0.10.3/Lexicon_0.10.3_amd64.deb",
          },
        ],
      },
    ];

    const monitor = await setupCspAndStubs(page, websiteServer.url, csp, {
      latest: releases[3],
      releases,
      repo: { stargazers_count: 50 },
    });

    await page.goto(`${websiteServer.url}/index.html`, { waitUntil: "networkidle" });
    await page.click("#platform-toggle");
    await expect(page.locator("#dl-linux-flatpak")).toHaveAttribute("href", beta10Flatpak);
    await expect(page.locator("#dl-linux-flatpak-beta")).toBeVisible();
    await expect(page.locator("#dl-linux-flatpak-beta")).toHaveText("Beta");
    await expect(page.locator("#extension-github-pkg-version")).toHaveText("Earlier v0.1.0");
    await expect(page.locator("#extension-github-release-tag")).toHaveText("v0.11.0-beta.10");

    const { violations, pageErrors, consoleErrors } = await monitor.collect();
    expect(violations).toEqual([]);
    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("index.html ignores tampered data-store-url when extension store status is live", async ({
    page,
    websiteServer,
  }) => {
    const csp = readGlobalCspFromHeaders();
    const chromeStoreUrl =
      "https://chromewebstore.google.com/detail/mpobgieneiepladgdcdmjneggffjaoai";
    const firefoxStoreUrl =
      "https://addons.mozilla.org/en-US/firefox/addon/lexicon-writer/";

    const monitor = await setupCspAndStubs(page, websiteServer.url, csp);

    await page.route(`${websiteServer.url}/index.html`, async (route) => {
      const response = await route.fetch();
      const body = (await response.text())
        .replace(
          `data-store-url="${chromeStoreUrl}"`,
          'data-store-url="javascript:alert(1)"',
        )
        .replace(
          `data-store-url="${firefoxStoreUrl}"`,
          'data-store-url="javascript:alert(2)"',
        );
      await route.fulfill({
        response,
        headers: { ...response.headers(), "content-security-policy": csp },
        body,
      });
    });

    await page.route(`${websiteServer.url}/script.js`, async (route) => {
      const response = await route.fetch();
      const body = (await response.text()).replace(
        "const EXTENSION_STORE_STATUS = { chrome: 'pending', firefox: 'pending' };",
        "const EXTENSION_STORE_STATUS = { chrome: 'live', firefox: 'live' };",
      );
      await route.fulfill({ response, body });
    });

    await page.goto(`${websiteServer.url}/index.html`, { waitUntil: "networkidle" });

    const chromeBtn = page.locator("#dl-extension-chrome");
    await expect(chromeBtn).toHaveAttribute("href", chromeStoreUrl);
    await expect(chromeBtn).not.toHaveAttribute("aria-disabled", /.+/);
    await expect(chromeBtn).not.toHaveAttribute("tabindex", /.+/);
    await expect(chromeBtn).not.toHaveClass(/\bis-store-pending\b/);
    await expect(chromeBtn).toHaveClass(/\bbtn-primary-cta\b/);
    await expect(chromeBtn.locator(".extension-dl-tag")).toHaveText("Chrome Web Store");

    const firefoxBtn = page.locator("#dl-extension-firefox");
    await expect(firefoxBtn).toHaveAttribute("href", firefoxStoreUrl);
    await expect(firefoxBtn).not.toHaveAttribute("aria-disabled", /.+/);
    await expect(firefoxBtn).not.toHaveAttribute("tabindex", /.+/);
    await expect(firefoxBtn).not.toHaveClass(/\bis-store-pending\b/);
    await expect(firefoxBtn.locator(".extension-dl-tag")).toHaveText("Firefox Add-ons");

    await expect(page.locator("#extension-store-review-note")).toBeHidden();
    await expect(page.locator("#extension-manual-install")).toBeHidden();

    const { violations, pageErrors, consoleErrors } = await monitor.collect();
    expect(violations).toEqual([]);
    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("index.html paginates GitHub releases for total download count", async ({
    page,
    websiteServer,
  }) => {
    const csp = readGlobalCspFromHeaders();
    const monitor = await setupCspAndStubs(page, websiteServer.url, csp);
    const requestedReleaseUrls: string[] = [];

    const page1Releases = [
      {
        tag_name: "v0.10.3",
        prerelease: false,
        draft: false,
        html_url: "https://github.com/AashishH15/Lexicon/releases/tag/v0.10.3",
        assets: [
          {
            name: "Lexicon_0.10.3_x64-setup.exe",
            download_count: 9737,
            browser_download_url:
              "https://github.com/AashishH15/Lexicon/releases/download/v0.10.3/Lexicon_0.10.3_x64-setup.exe",
          },
        ],
      },
      ...Array.from({ length: 99 }, (_, i) => ({
        tag_name: `v0.9.${i}`,
        prerelease: false,
        draft: false,
        html_url: `https://github.com/AashishH15/Lexicon/releases/tag/v0.9.${i}`,
        assets: [],
      })),
    ];

    const page2Releases = [
      {
        tag_name: "v0.1.0",
        prerelease: false,
        draft: false,
        html_url: "https://github.com/AashishH15/Lexicon/releases/tag/v0.1.0",
        assets: [
          {
            name: "Lexicon_0.1.0_x64-setup.exe",
            download_count: 117,
            browser_download_url:
              "https://github.com/AashishH15/Lexicon/releases/download/v0.1.0/Lexicon_0.1.0_x64-setup.exe",
          },
        ],
      },
    ];

    await page.route("https://api.github.com/**", (route) => {
      const reqUrl = new URL(route.request().url());
      if (reqUrl.pathname.endsWith("/releases/latest")) {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(page1Releases[0]),
        });
      }
      if (reqUrl.pathname.endsWith("/releases")) {
        requestedReleaseUrls.push(reqUrl.toString());
        const pageNum = reqUrl.searchParams.get("page") ?? "1";
        if (pageNum === "2") {
          return route.fulfill({
            status: 200,
            contentType: "application/json",
            headers: {
              "access-control-expose-headers": "Link",
              link:
                '<https://api.github.com/repositories/1301229190/releases?per_page=100&page=1>; rel="prev", ' +
                '<https://api.github.com/repositories/1301229190/releases?per_page=100&page=1>; rel="first"',
            },
            body: JSON.stringify(page2Releases),
          });
        }
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          headers: {
            "access-control-expose-headers": "Link",
            link:
              '<https://api.github.com/repositories/1301229190/releases?per_page=100&page=2>; rel="next", ' +
              '<https://api.github.com/repositories/1301229190/releases?per_page=100&page=2>; rel="last"',
          },
          body: JSON.stringify(page1Releases),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ stargazers_count: 249 }),
      });
    });

    await page.goto(`${websiteServer.url}/index.html`, { waitUntil: "networkidle" });

    expect(requestedReleaseUrls).toEqual([
      "https://api.github.com/repos/AashishH15/Lexicon/releases?per_page=100",
      "https://api.github.com/repos/AashishH15/Lexicon/releases?per_page=100&page=2",
    ]);
    await expect(page.locator("#download-count-text")).toHaveText("9850+ downloads");
    await expect(page.locator("#trust-downloads")).toHaveText("9850+");

    const { violations, pageErrors, consoleErrors } = await monitor.collect();
    expect(violations).toEqual([]);
    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("index.html keeps page 1 release totals when page 2 fails", async ({
    page,
    websiteServer,
  }) => {
    const csp = readGlobalCspFromHeaders();
    const monitor = await setupCspAndStubs(page, websiteServer.url, csp);
    const consoleErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });

    const requestedReleaseUrls: string[] = [];
    const page1Releases = [
      {
        tag_name: "v0.10.3",
        prerelease: false,
        draft: false,
        html_url: "https://github.com/AashishH15/Lexicon/releases/tag/v0.10.3",
        assets: [
          {
            name: "Lexicon_0.10.3_x64-setup.exe",
            download_count: 9737,
            browser_download_url:
              "https://github.com/AashishH15/Lexicon/releases/download/v0.10.3/Lexicon_0.10.3_x64-setup.exe",
          },
        ],
      },
    ];

    await page.route("https://api.github.com/**", (route) => {
      const reqUrl = new URL(route.request().url());
      if (reqUrl.pathname.endsWith("/releases/latest")) {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(page1Releases[0]),
        });
      }
      if (reqUrl.pathname.endsWith("/releases")) {
        requestedReleaseUrls.push(reqUrl.toString());
        if (reqUrl.searchParams.get("page") === "2") {
          return route.fulfill({
            status: 403,
            contentType: "application/json",
            body: JSON.stringify({ message: "API rate limit exceeded" }),
          });
        }
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          headers: {
            "access-control-expose-headers": "Link",
            link: '<https://api.github.com/repositories/1301229190/releases?per_page=100&page=2>; rel="next"',
          },
          body: JSON.stringify(page1Releases),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ stargazers_count: 249 }),
      });
    });

    await page.goto(`${websiteServer.url}/index.html`, { waitUntil: "networkidle" });
    expect(requestedReleaseUrls).toEqual([
      "https://api.github.com/repos/AashishH15/Lexicon/releases?per_page=100",
      "https://api.github.com/repos/AashishH15/Lexicon/releases?per_page=100&page=2",
    ]);
    await expect(page.locator("#download-count-text")).toHaveText("9735+ downloads");
    await expect(page.locator("#trust-downloads")).toHaveText("9735+");

    const { violations, pageErrors } = await monitor.collect();
    expect(violations).toEqual([]);
    expect(pageErrors).toEqual([]);
    // Chromium logs the mocked HTTP 403 as a console error; no other errors allowed.
    expect(consoleErrors.every((msg) => msg.includes("403"))).toBe(true);
  });

  test("index.html falls back when release html_url fails validation", async ({
    page,
    websiteServer,
  }) => {
    const csp = readGlobalCspFromHeaders();
    const monitor = await setupCspAndStubs(page, websiteServer.url, csp, {
      latest: {
        tag_name: "v0.10.3",
        html_url: "https://evil.example/Lexicon/releases/latest",
        assets: [],
      },
      releases: [],
      repo: { stargazers_count: 10 },
    });

    await page.goto(`${websiteServer.url}/index.html`, { waitUntil: "networkidle" });
    await expect(page.locator("#primary-download-btn")).toHaveAttribute(
      "href",
      "https://github.com/AashishH15/Lexicon/releases/latest",
    );

    const { violations, pageErrors, consoleErrors } = await monitor.collect();
    expect(violations).toEqual([]);
    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("benchmark.html interactive controls work under strict CSP", async ({
    page,
    websiteServer,
  }) => {
    const csp = readGlobalCspFromHeaders();
    const monitor = await setupCspAndStubs(page, websiteServer.url, csp);

    await page.goto(`${websiteServer.url}/benchmark.html`, { waitUntil: "networkidle" });

    // Preset filter button
    await page.locator("#filter-sweet").click();
    await expect(page.locator("#filter-sweet")).toHaveClass(/\bactive\b/);
    await expect(page.locator('#pareto-legend .legend-entry[data-tier="Standard"]')).toHaveClass(
      /\bactive\b/,
    );

    // KPI card click and keyboard activation
    await page.locator('.kpi-card[data-preset="quality"]').click();
    await expect(page.locator("#filter-quality")).toHaveClass(/\bactive\b/);
    await expect(page.locator('#pareto-legend .legend-entry[data-tier="Quality"]')).toHaveClass(
      /\bactive\b/,
    );

    const speedCard = page.locator('.kpi-card[data-preset="speed"]');
    await speedCard.focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("#filter-speed")).toHaveClass(/\bactive\b/);
    await expect(page.locator('#pareto-legend .legend-entry[data-tier="Normal"]')).toHaveClass(
      /\bactive\b/,
    );

    await page.locator("#filter-all").click();
    await expect(page.locator("#filter-all")).toHaveClass(/\bactive\b/);

    // Frontier envelope toggle
    const frontierBtn = page.locator("#frontier-toggle-btn");
    await expect(frontierBtn).toHaveClass(/\bactive\b/);
    await frontierBtn.click();
    await expect(frontierBtn).not.toHaveClass(/\bactive\b/);
    await frontierBtn.click();
    await expect(frontierBtn).toHaveClass(/\bactive\b/);

    // Bar hover and click tooltip (bar click should not toggle tier selection)
    const barRect = page.locator('#bar-chart-svg rect[data-bar-tier="Standard"]');
    await barRect.dispatchEvent("mouseover");
    await expect(page.locator("#chart-tooltip")).toContainText("Standard Tier");
    await barRect.dispatchEvent("click");
    await expect(page.locator('#pareto-legend .legend-entry[data-tier="Standard"]')).not.toHaveClass(
      /\bactive\b/,
    );
    await barRect.dispatchEvent("mouseout");

    // Pareto circle hover crosshairs and tooltip
    const paretoDot = page.locator('#pareto-chart-svg circle[data-pareto-tier="Quality"]');
    await paretoDot.dispatchEvent("mouseover");
    await expect(page.locator("#crosshair-layer line")).toHaveCount(2);
    await expect(page.locator("#chart-tooltip")).toContainText("Quality Tier");
    await paretoDot.dispatchEvent("mouseout");
    await expect(page.locator("#crosshair-layer line")).toHaveCount(0);

    // Leaderboard row click selects tier
    await page.locator('#matrix-tbody tr[data-tier="Standard"]').click();
    await expect(page.locator('#matrix-tbody tr[data-tier="Standard"]')).toHaveClass(/\brow-active\b/);

    // Switch to Detailed Matrix, sort column, reset sort
    await page.locator('#table-view-ctrl [data-view="matrix"]').click();
    await expect(page.locator("#matrix-table")).not.toHaveClass(/\bis-leaderboard\b/);
    await expect(page.locator("#matrix-thead th")).toHaveCount(13);

    const latencyTh = page.locator('#matrix-thead th[data-col="latency"]');
    await latencyTh.click();
    await expect(latencyTh).toHaveClass(/\bsort-active\b/);

    await page.locator("#btn-reset-sort").click();
    await expect(page.locator("#matrix-thead th.sort-active")).toHaveCount(0);

    const { violations, pageErrors, consoleErrors } = await monitor.collect();
    expect(violations).toEqual([]);
    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });
});
