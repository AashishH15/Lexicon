import type { BrowserContext } from "@playwright/test";
import { expect, test, type ExtensionBackendController } from "../../fixtures/extension";

const MAX_FIELDS_PER_FRAME = 50;
const MAX_CHECKS_PER_TAB = 4;
const TYPO_MATCH = {
  token: "errror",
  message: "Possible spelling mistake found.",
  replacements: ["error"],
  category: "TYPOS",
};

function textareas(count: number, label: string): string {
  return Array.from(
    { length: count },
    (_, index) =>
      `<textarea id="field-${index}" style="width:90px;height:24px">${label} ${index} errror</textarea>`,
  ).join("");
}

async function servePage(context: BrowserContext, url: string, body: string): Promise<void> {
  await context.route(url, (route) =>
    route.fulfill({
      contentType: "text/html; charset=utf-8",
      body: `<!doctype html><title>Limits</title><body>${body}</body>`,
    }),
  );
}

function checkedTexts(backend: ExtensionBackendController): Set<string> {
  return new Set(
    backend.requests
      .filter((request) => request.path === "/grammar/check" && request.body)
      .map((request) => String(request.body!.text)),
  );
}

test.describe("Extension check limits", () => {
  test("checks 50 fields on a crowded page, plus the field in use", async ({
    extensionContext,
    extensionBackend,
    extensionId,
    fixtureServer,
  }) => {
    void extensionId;
    extensionBackend.setMatches([TYPO_MATCH]);
    const url = `${fixtureServer.url}/crowded.html`;
    await servePage(extensionContext, url, textareas(120, "Crowded"));

    const page = await extensionContext.newPage();
    await page.goto(url);
    // Every field is in view, so only the limit can stop a check.
    await expect(page.locator("#field-119")).toBeInViewport();
    await expect
      .poll(() => checkedTexts(extensionBackend).size, { timeout: 20_000 })
      .toBe(MAX_FIELDS_PER_FRAME);
    // Longer than the scan and check delays, so a later check would show here.
    await page.waitForTimeout(2_000);
    expect(checkedTexts(extensionBackend).size).toBe(MAX_FIELDS_PER_FRAME);
    expect(checkedTexts(extensionBackend)).not.toContain("Crowded 100 errror");

    const field = page.locator("#field-100");
    await field.click();
    await expect
      .poll(() => checkedTexts(extensionBackend).has("Crowded 100 errror"))
      .toBe(true);
    const fieldBox = (await field.boundingBox())!;
    await expect
      .poll(async () => {
        const squiggles = page.locator("#lexicon-squiggle-layer .lexicon-squiggle");
        const boxes = await Promise.all(
          (await squiggles.all()).map((squiggle) => squiggle.boundingBox()),
        );
        return boxes.some(
          (box) =>
            box &&
            box.x >= fieldBox.x &&
            box.x <= fieldBox.x + fieldBox.width &&
            box.y >= fieldBox.y &&
            box.y <= fieldBox.y + fieldBox.height,
        );
      })
      .toBe(true);

    // Removed fields free their places for fields past the limit.
    await page.evaluate(() => {
      for (let index = 0; index < 40; index += 1) {
        document.getElementById(`field-${index}`)?.remove();
      }
    });
    await expect
      .poll(() => checkedTexts(extensionBackend).has("Crowded 80 errror"))
      .toBe(true);
  });

  test("runs at most 4 checks at once across the frames of a tab", async ({
    extensionContext,
    extensionBackend,
    extensionId,
    fixtureServer,
  }) => {
    void extensionId;
    const frameCount = 10;
    const fieldsPerFrame = 3;
    let running = 0;
    let mostRunning = 0;
    await extensionContext.route("http://127.0.0.1:18000/grammar/check", async (route) => {
      if (route.request().method() !== "POST") {
        await route.fallback();
        return;
      }
      running += 1;
      mostRunning = Math.max(mostRunning, running);
      await new Promise((resolve) => setTimeout(resolve, 300));
      running -= 1;
      await route.fallback();
    });

    const frames: string[] = [];
    for (let index = 0; index < frameCount; index += 1) {
      const frameUrl = `${fixtureServer.url}/frame-${index}.html`;
      await servePage(
        extensionContext,
        frameUrl,
        textareas(fieldsPerFrame, `Frame ${index} field`),
      );
      frames.push(`<iframe src="${frameUrl}" width="220" height="150"></iframe>`);
    }
    const url = `${fixtureServer.url}/many-frames.html`;
    await servePage(extensionContext, url, frames.join(""));

    const page = await extensionContext.newPage();
    await page.goto(url);
    await expect
      .poll(() => checkedTexts(extensionBackend).size, { timeout: 30_000 })
      .toBe(frameCount * fieldsPerFrame);
    expect(mostRunning).toBe(MAX_CHECKS_PER_TAB);
  });
});
