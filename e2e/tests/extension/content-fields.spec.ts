import {
  expect,
  findClosedShadowBoxes,
  test,
} from "../../fixtures/extension";

test.describe("Extension Content Scripts & Closed Shadow DOM", () => {
  test("renders page-layer squiggles on textarea and contenteditable, skips single-line input, and applies fixes from the closed Shadow DOM badge panel", async ({
    extensionContext,
    extensionBackend,
    extensionId,
    fixtureServer,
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

    const page = await extensionContext.newPage();
    await page.goto(`${fixtureServer.url}/field-page.html`);

    // 1. Textarea: type typo -> verify squiggle overlaps textarea -> open badge panel -> click Apply
    const notes = page.locator("#notes");
    await notes.click();
    await page.keyboard.type("An errror in notes");

    const squiggles = page.locator("#lexicon-squiggle-layer .lexicon-squiggle");
    await expect(squiggles.first()).toBeVisible();

    const notesBox = await notes.boundingBox();
    const sqBox = await squiggles.first().boundingBox();
    expect(notesBox).toBeTruthy();
    expect(sqBox).toBeTruthy();
    expect(sqBox!.x).toBeGreaterThanOrEqual(notesBox!.x);
    expect(sqBox!.x + sqBox!.width).toBeLessThanOrEqual(
      notesBox!.x + notesBox!.width,
    );
    expect(sqBox!.y).toBeGreaterThanOrEqual(notesBox!.y);
    expect(sqBox!.y).toBeLessThanOrEqual(notesBox!.y + notesBox!.height);

    // Badge rendered in closed Shadow DOM: click the one inside #notes rect
    await expect
      .poll(async () => {
        const badges = await findClosedShadowBoxes(page, "badge");
        return badges.filter(
          (b) =>
            b.x >= notesBox!.x &&
            b.x <= notesBox!.x + notesBox!.width &&
            b.y >= notesBox!.y &&
            b.y <= notesBox!.y + notesBox!.height,
        ).length;
      })
      .toBeGreaterThan(0);

    const badges = await findClosedShadowBoxes(page, "badge");
    const notesBadge = badges.find(
      (b) =>
        b.x >= notesBox!.x &&
        b.x <= notesBox!.x + notesBox!.width &&
        b.y >= notesBox!.y &&
        b.y <= notesBox!.y + notesBox!.height,
    )!;
    await page.mouse.click(notesBadge.x, notesBadge.y);

    await expect
      .poll(async () => (await findClosedShadowBoxes(page, "apply")).length)
      .toBeGreaterThan(0);

    const applyBtns = await findClosedShadowBoxes(page, "apply");
    await page.mouse.click(applyBtns[0].x, applyBtns[0].y);

    await expect(notes).toHaveValue("An error in notes");
    const log = page.locator("#event-log");
    await expect(log).toHaveAttribute("data-last-target", "notes");
    const afterTextareaCount = Number(
      await log.getAttribute("data-input-count"),
    );
    expect(afterTextareaCount).toBeGreaterThan(0);

    // 2. Single-line <input type="text"> is intentionally ignored by detectEditable.js
    const subject = page.locator("#subject");
    await subject.click();
    await page.keyboard.type("Subject errror");
    await page.waitForTimeout(700);
    const subjectBox = await subject.boundingBox();
    const currentCount = await squiggles.count();
    for (let i = 0; i < currentCount; i++) {
      const box = await squiggles.nth(i).boundingBox();
      if (
        box &&
        subjectBox &&
        box.y >= subjectBox.y &&
        box.y <= subjectBox.y + subjectBox.height
      ) {
        throw new Error("Unexpected squiggle rendered on single-line <input>");
      }
    }

    // 3. contenteditable="true": verify squiggle click opens tooltip .chip,
    // then apply fix via #rich-box's closed Shadow DOM badge -> .apply.
    const rich = page.locator("#rich-box");
    await rich.click();
    await page.keyboard.type("Rich errror line");

    const richBox = await rich.boundingBox();
    let richSquiggle: { x: number; y: number; width: number; height: number } | null = null;
    await expect
      .poll(async () => {
        const count = await squiggles.count();
        for (let i = 0; i < count; i++) {
          const box = await squiggles.nth(i).boundingBox();
          if (
            box &&
            richBox &&
            box.y >= richBox.y &&
            box.y <= richBox.y + richBox.height
          ) {
            richSquiggle = box;
            return true;
          }
        }
        return false;
      })
      .toBe(true);

    await page.mouse.click(
      richSquiggle!.x + richSquiggle!.width / 2,
      richSquiggle!.y - 4,
    );
    await expect
      .poll(async () => (await findClosedShadowBoxes(page, "chip")).length)
      .toBeGreaterThan(0);

    await expect
      .poll(async () => {
        const b = await findClosedShadowBoxes(page, "badge");
        return b.some(
          (item) =>
            item.x >= richBox!.x &&
            item.x <= richBox!.x + richBox!.width &&
            item.y >= richBox!.y &&
            item.y <= richBox!.y + richBox!.height,
        );
      })
      .toBe(true);

    const richBadges = await findClosedShadowBoxes(page, "badge");
    const richBadge = richBadges.find(
      (item) =>
        item.x >= richBox!.x &&
        item.x <= richBox!.x + richBox!.width &&
        item.y >= richBox!.y &&
        item.y <= richBox!.y + richBox!.height,
    )!;
    await page.mouse.click(richBadge.x, richBadge.y);

    await expect
      .poll(async () => (await findClosedShadowBoxes(page, "apply")).length)
      .toBeGreaterThan(0);

    const richApplyBtns = await findClosedShadowBoxes(page, "apply");
    await page.mouse.click(richApplyBtns[0].x, richApplyBtns[0].y);

    await expect(rich).toContainText("Rich error line");
    await expect(log).toHaveAttribute("data-last-target", "rich-box");
  });

  test("renders squiggles and Shadow DOM badge cleanly on dark-mode page", async ({
    extensionContext,
    extensionBackend,
    extensionId,
    fixtureServer,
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

    const page = await extensionContext.newPage();
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));

    await page.goto(`${fixtureServer.url}/field-page.html?theme=dark`);
    await page.locator("#notes").click();
    await page.keyboard.type("Dark theme errror check");

    await expect(
      page.locator("#lexicon-squiggle-layer .lexicon-squiggle").first(),
    ).toBeVisible();
    await expect
      .poll(async () => (await findClosedShadowBoxes(page, "badge")).length)
      .toBeGreaterThan(0);
    expect(errors).toEqual([]);
  });
});
