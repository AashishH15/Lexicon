import type { Frame, Page } from "@playwright/test";
import path from "node:path";
import { expect, test } from "../../fixtures/extension";
import { E2E_DIR, startStaticDirServer, type ManagedServer } from "../../fixtures/servers";

async function typeTypoInFrame(page: Page, frame: Frame): Promise<void> {
  const notes = frame.locator("#frame-notes");
  await expect(notes).toBeVisible();
  await notes.click();
  await page.keyboard.type("An errror inside the frame");
}

async function waitForFrameSquiggle(frame: Frame): Promise<void> {
  await expect(
    frame.locator("#lexicon-squiggle-layer .lexicon-squiggle").first(),
  ).toBeVisible({ timeout: 15_000 });
}

/**
 * Cross-origin frames can attach the content script after the first keystrokes.
 * Re-dispatch a bubbling input event from the page world so a late listener still runs.
 * (Content-script globals are not visible to frame.evaluate — isolated world.)
 */
async function nudgeFrameInput(frame: Frame): Promise<void> {
  await frame.evaluate(() => {
    const el = document.getElementById("frame-notes") as HTMLTextAreaElement | null;
    if (!el) return;
    if (!el.value.includes("errror")) {
      el.value = "An errror inside the frame";
    }
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

test.describe("Extension iframe coverage", () => {
  test.describe("same-origin iframe", () => {
    for (let attempt = 1; attempt <= 5; attempt++) {
      test(`checks the nested frame editor (${attempt}/5)`, async ({
        extensionContext,
        extensionBackend,
        fixtureServer,
      }) => {
        extensionBackend.setMatches([
          {
            token: "errror",
            message: "Possible spelling mistake found.",
            replacements: ["error"],
            category: "TYPOS",
          },
        ]);

        const page = await extensionContext.newPage();
        await page.goto(`${fixtureServer.url}/iframe-host.html`);

        await expect(page.frameLocator("#editor-frame").locator("#frame-notes")).toBeVisible();
        const child = page.frames().find((f) => f.url().includes("iframe-inner.html"));
        expect(child).toBeTruthy();
        await typeTypoInFrame(page, child!);
        await waitForFrameSquiggle(child!);

        // Top-document field still works independently.
        await page.locator("#host-notes").click();
        await page.keyboard.type("Host errror too");
        await expect(
          page.locator("#lexicon-squiggle-layer .lexicon-squiggle").first(),
        ).toBeVisible();
      });
    }

    test("ignores untrusted iframe query parameters and non-numeric ports", async ({
      extensionContext,
      fixtureServer,
    }) => {
      const page = await extensionContext.newPage();
      await page.route("https://evil.example/**", (route) => route.abort());
      await page.goto(
        `${fixtureServer.url}/iframe-host.html?inner=${encodeURIComponent("https://evil.example/evil.html")}&port=1234abc`,
      );

      await expect(
        page.frameLocator("#editor-frame").locator("#frame-notes"),
      ).toBeVisible();
      await expect(page.locator("#editor-frame")).toHaveAttribute(
        "src",
        "./iframe-inner.html",
      );
      const childUrl = page
        .frames()
        .find((f) => f !== page.mainFrame())
        ?.url();
      expect(childUrl).toBe(`${fixtureServer.url}/iframe-inner.html`);
    });
  });

  test.describe("cross-origin iframe (127.0.0.1 ↔ localhost)", () => {
    let crossOriginServer: ManagedServer | null = null;

    test.beforeAll(async () => {
      // Parent stays on 127.0.0.1 (fixtureServer). Inner page is served from
      // localhost so the iframe is a different origin.
      crossOriginServer = await startStaticDirServer(path.join(E2E_DIR, "fixtures"), {
        host: "localhost",
      });
    });

    test.afterAll(async () => {
      await crossOriginServer?.stop();
      crossOriginServer = null;
    });

    for (let attempt = 1; attempt <= 5; attempt++) {
      test(`checks a cross-origin nested frame (${attempt}/5)`, async ({
        extensionContext,
        extensionBackend,
        fixtureServer,
      }) => {
        expect(crossOriginServer).toBeTruthy();
        extensionBackend.setMatches([
          {
            token: "errror",
            message: "Possible spelling mistake found.",
            replacements: ["error"],
            category: "TYPOS",
          },
        ]);

        const page = await extensionContext.newPage();
        await page.goto(
          `${fixtureServer.url}/iframe-host.html?port=${crossOriginServer!.port}`,
        );

        await expect
          .poll(() =>
            page.frames().some((f) => f.url().startsWith(crossOriginServer!.url)),
          )
          .toBe(true);
        const child = page.frames().find((f) => f.url().startsWith(crossOriginServer!.url))!;
        await expect(child.locator("#frame-notes")).toBeVisible();

        await typeTypoInFrame(page, child);
        const squiggle = child.locator("#lexicon-squiggle-layer .lexicon-squiggle").first();
        try {
          await expect(squiggle).toBeVisible({ timeout: 5_000 });
        } catch {
          await nudgeFrameInput(child);
          await expect(squiggle).toBeVisible({ timeout: 15_000 });
        }

        const hostOrigin = new URL(fixtureServer.url).origin;
        const frameOrigin = new URL(child.url()).origin;
        expect(hostOrigin).not.toBe(frameOrigin);
      });
    }

    test("keeps checking a cross-origin frame when the host site is disabled", async ({
      extensionContext,
      extensionBackend,
      extensionId,
      fixtureServer,
      openPopupForUrl,
    }) => {
      void extensionId;
      extensionBackend.setMatches([
        {
          token: "errror",
          message: "Possible spelling mistake found.",
          replacements: ["error"],
          category: "TYPOS",
        },
      ]);

      const hostUrl = `${fixtureServer.url}/iframe-host.html?port=${crossOriginServer!.port}`;
      // The toolbar popup grants activeTab, which exposes tab.url to the background.
      // This test opens the popup as a page, so the test supplies the URL instead.
      const [worker] = extensionContext.serviceWorkers();
      await worker.evaluate((url) => {
        interface TabsApi {
          query: (info: Record<string, unknown>) => Promise<Array<{ url?: string }>>;
        }
        const key = Symbol.for("lexicon.e2e.originalTabsQuery");
        const holder = globalThis as unknown as {
          browser: { tabs: TabsApi };
          [key: symbol]: TabsApi["query"] | undefined;
        };
        const { tabs } = holder.browser;
        const originalQuery = tabs.query.bind(tabs);
        holder[key] = originalQuery;
        tabs.query = async (info) =>
          (await originalQuery(info)).map((tab) => ({ ...tab, url: tab.url || url }));
      }, hostUrl);
      try {
        const page = await extensionContext.newPage();
        await page.goto(hostUrl);
        await expect
          .poll(() =>
            page.frames().some((f) => f.url().startsWith(crossOriginServer!.url)),
          )
          .toBe(true);
        const child = page.frames().find((f) => f.url().startsWith(crossOriginServer!.url))!;
        const hostSquiggles = page.locator("#lexicon-squiggle-layer .lexicon-squiggle");
        const frameSquiggles = child.locator("#lexicon-squiggle-layer .lexicon-squiggle");

        await page.locator("#host-notes").click();
        await page.keyboard.type("Host errror");
        await expect(hostSquiggles.first()).toBeVisible();
        await typeTypoInFrame(page, child);
        await expect(async () => {
          await nudgeFrameInput(child);
          await expect(frameSquiggles.first()).toBeVisible({ timeout: 2_000 });
        }).toPass();

        const popup = await openPopupForUrl(hostUrl);
        const disableSite = popup.locator("#disable-site");
        await expect(disableSite).toBeEnabled();
        await disableSite.check();
        await expect(popup.locator("#settings-status")).toContainText(
          "Lexicon is disabled on this site.",
        );

        await page.bringToFront();
        await expect(hostSquiggles).toHaveCount(0);
        const checksBefore = extensionBackend.requests.filter(
          (r) => r.path === "/grammar/check",
        ).length;
        await child.locator("#frame-notes").fill("Another errror in the frame");
        await expect
          .poll(
            () =>
              extensionBackend.requests.filter((r) => r.path === "/grammar/check").length,
          )
          .toBeGreaterThan(checksBefore);
        await expect(frameSquiggles.first()).toBeVisible();
      } finally {
        await worker
          .evaluate(() => {
            interface TabsApi {
              query: (info: Record<string, unknown>) => Promise<Array<{ url?: string }>>;
            }
            const key = Symbol.for("lexicon.e2e.originalTabsQuery");
            const holder = globalThis as unknown as {
              browser: { tabs: TabsApi };
              [key: symbol]: TabsApi["query"] | undefined;
            };
            const originalQuery = holder[key];
            if (originalQuery) {
              holder.browser.tabs.query = originalQuery;
              delete holder[key];
            }
          })
          .catch(() => {});
      }
    });

    test("stops checking when a subframe navigates from an enabled host to a disabled host", async ({
      extensionContext,
      extensionBackend,
      fixtureServer,
      openPopupForUrl,
    }) => {
      extensionBackend.setMatches([
        {
          token: "errror",
          message: "Possible spelling mistake found.",
          replacements: ["error"],
          category: "TYPOS",
        },
      ]);

      const hostUrl = `${fixtureServer.url}/iframe-host.html?port=${crossOriginServer!.port}`;
      const [worker] = extensionContext.serviceWorkers();
      await worker.evaluate((url) => {
        interface TabsApi {
          query: (info: Record<string, unknown>) => Promise<Array<{ url?: string }>>;
        }
        const key = Symbol.for("lexicon.e2e.originalTabsQuery");
        const holder = globalThis as unknown as {
          browser: { tabs: TabsApi };
          [key: symbol]: TabsApi["query"] | undefined;
        };
        const { tabs } = holder.browser;
        const originalQuery = tabs.query.bind(tabs);
        holder[key] = originalQuery;
        tabs.query = async (info) =>
          (await originalQuery(info)).map((tab) => ({ ...tab, url: tab.url || url }));
      }, hostUrl);
      try {
        const page = await extensionContext.newPage();
        await page.goto(hostUrl);
        await expect
          .poll(() =>
            page.frames().some((f) => f.url().startsWith(crossOriginServer!.url)),
          )
          .toBe(true);
        const child = page.frames().find((f) => f.url().startsWith(crossOriginServer!.url))!;
        const frameSquiggles = child.locator("#lexicon-squiggle-layer .lexicon-squiggle");
        await expect(async () => {
          await nudgeFrameInput(child);
          await expect(frameSquiggles.first()).toBeVisible({ timeout: 2_000 });
        }).toPass();

        // Disable the parent host (127.0.0.1) while the child iframe is enabled on localhost.
        const popup = await openPopupForUrl(hostUrl);
        const disableSite = popup.locator("#disable-site");
        await expect(disableSite).toBeEnabled();
        await disableSite.check();
        await expect(popup.locator("#settings-status")).toContainText(
          "Lexicon is disabled on this site.",
        );
        await popup.close();

        // Navigate only the subframe from enabled localhost to disabled 127.0.0.1.
        await page.bringToFront();
        const disabledInnerUrl = `${fixtureServer.url}/iframe-inner.html`;
        await page.evaluate((nextUrl) => {
          const frame = document.getElementById("editor-frame") as HTMLIFrameElement;
          frame.src = nextUrl;
        }, disabledInnerUrl);
        await expect
          .poll(() => page.frames().some((f) => f.url() === disabledInnerUrl))
          .toBe(true);
        const navigatedChild = page
          .frames()
          .find((f) => f.url() === disabledInnerUrl)!;
        const notes = navigatedChild.locator("#frame-notes");
        await expect(notes).toBeVisible();
        await notes.fill("NAV_DISABLED errror");
        await notes.focus();
        await page.keyboard.press("Alt+Shift+L");
        await page.waitForTimeout(900);

        const checked = extensionBackend.requests
          .filter((r) => r.path === "/grammar/check" && r.body)
          .map((r) => String(r.body!.text));
        expect(checked.some((text) => text.includes("NAV_DISABLED"))).toBe(false);
        await expect(
          navigatedChild.locator("#lexicon-squiggle-layer .lexicon-squiggle"),
        ).toHaveCount(0);
      } finally {
        await worker
          .evaluate(() => {
            interface TabsApi {
              query: (info: Record<string, unknown>) => Promise<Array<{ url?: string }>>;
            }
            const key = Symbol.for("lexicon.e2e.originalTabsQuery");
            const holder = globalThis as unknown as {
              browser: { tabs: TabsApi };
              [key: symbol]: TabsApi["query"] | undefined;
            };
            const originalQuery = holder[key];
            if (originalQuery) {
              holder.browser.tabs.query = originalQuery;
              delete holder[key];
            }
          })
          .catch(() => {});
      }
    });
  });
});
