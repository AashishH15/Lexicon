import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests",
  timeout: 45_000,
  expect: {
    timeout: 10_000,
    toHaveScreenshot: {
      maxDiffPixelRatio: 0.02,
    },
  },
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: [
    ["list"],
    ["html", { open: "never", outputFolder: "playwright-report" }],
  ],
  use: {
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },
  globalSetup: "./global-setup.ts",
  projects: [
    {
      name: "frontend",
      testMatch: "frontend/**/*.spec.ts",
      workers: 1,
      use: { browserName: "chromium", headless: true },
    },
    {
      name: "extension",
      testMatch: "extension/**/*.spec.ts",
      workers: 1,
    },
    {
      name: "website",
      testMatch: "website/**/*.spec.ts",
      use: { browserName: "chromium", headless: true },
    },
    {
      name: "fullstack",
      testMatch: "fullstack/**/*.spec.ts",
      workers: 1,
      use: { browserName: "chromium", headless: true },
    },
    {
      name: "visual",
      testMatch: "visual/**/*.spec.ts",
      workers: 1,
      use: {
        browserName: "chromium",
        headless: true,
        viewport: { width: 1280, height: 800 },
      },
    },
  ],
});
