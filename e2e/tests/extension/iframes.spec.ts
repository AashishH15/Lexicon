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
  });
});
