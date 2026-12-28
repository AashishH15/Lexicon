import type { CDPSession, Page } from "@playwright/test";
import {
  expect,
  findClosedShadowBoxes,
  test,
} from "../../fixtures/extension";

interface CdpBoxRect {
  text: string;
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
  x: number;
  y: number;
}

interface CdpNode {
  nodeId: number;
  nodeName: string;
  nodeValue?: string;
  attributes?: string[];
  children?: CdpNode[];
  shadowRoots?: CdpNode[];
  contentDocument?: CdpNode;
}

async function findClosedShadowRects(
  page: Page,
  classToken: string,
): Promise<CdpBoxRect[]> {
  const cdp: CDPSession = await page.context().newCDPSession(page);
  const getAttr = (node: CdpNode, name: string): string | null => {
    const attrs = node.attributes || [];
    for (let i = 0; i + 1 < attrs.length; i += 2) {
      if (attrs[i] === name) return attrs[i + 1];
    }
    return null;
  };
  const collectText = (node: CdpNode): string => {
    if (node.nodeName === "#text") return node.nodeValue || "";
    return (node.children || []).map(collectText).join("");
  };
  const visit = (node: CdpNode, inShadow: boolean, out: CdpNode[]) => {
    if (inShadow && (getAttr(node, "class") || "").split(/\s+/).includes(classToken)) {
      out.push(node);
    }
    for (const sr of node.shadowRoots || []) visit(sr, true, out);
    for (const child of node.children || []) visit(child, inShadow, out);
    if (node.contentDocument) visit(node.contentDocument, inShadow, out);
  };
  try {
    const { root } = (await cdp.send("DOM.getDocument", {
      depth: -1,
      pierce: true,
    })) as { root: CdpNode };
    const matched: CdpNode[] = [];
    visit(root, false, matched);
    const rects: CdpBoxRect[] = [];
    for (const node of matched) {
      try {
        const { model } = (await cdp.send("DOM.getBoxModel", {
          nodeId: node.nodeId,
        })) as { model: { border: number[] } };
        const q = model.border;
        const left = Math.min(q[0], q[2], q[4], q[6]);
        const right = Math.max(q[0], q[2], q[4], q[6]);
        const top = Math.min(q[1], q[3], q[5], q[7]);
        const bottom = Math.max(q[1], q[3], q[5], q[7]);
        rects.push({
          text: collectText(node).trim(),
          left,
          top,
          right,
          bottom,
          width: right - left,
          height: bottom - top,
          x: (left + right) / 2,
          y: (top + bottom) / 2,
        });
      } catch {
        // Hidden element has no layout box model.
      }
    }
    return rects;
  } finally {
    await cdp.detach().catch(() => {});
  }
}

function rectsOverlap(
  a: { left: number; top: number; right: number; bottom: number },
  b: { left: number; top: number; right: number; bottom: number },
): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

test.describe("Extension Content Scripts & Closed Shadow DOM", () => {
  test("renders page-layer squiggles on textarea, single-line input, and contenteditable, and applies fixes from the closed Shadow DOM badge panel", async ({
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

    // 2. Single-line <input type="text"> is proofread with a vertically centered badge (6px right inset)
    const subject = page.locator("#subject");
    await subject.click();
    await page.keyboard.type("Subject errror");
    const subjectBox = (await subject.boundingBox())!;

    let subjectSquiggle: { x: number; y: number; width: number; height: number } | null = null;
    await expect
      .poll(async () => {
        const count = await squiggles.count();
        for (let i = 0; i < count; i++) {
          const box = await squiggles.nth(i).boundingBox();
          if (
            box &&
            box.y >= subjectBox.y &&
            box.y <= subjectBox.y + subjectBox.height
          ) {
            subjectSquiggle = box;
            return true;
          }
        }
        return false;
      })
      .toBe(true);
    expect(subjectSquiggle!.x).toBeGreaterThanOrEqual(subjectBox.x);
    expect(subjectSquiggle!.x + subjectSquiggle!.width).toBeLessThanOrEqual(
      subjectBox.x + subjectBox.width,
    );

    await expect
      .poll(async () => {
        const allBadges = await findClosedShadowRects(page, "badge");
        return allBadges.filter(
          (b) =>
            b.x >= subjectBox.x &&
            b.x <= subjectBox.x + subjectBox.width &&
            b.y >= subjectBox.y &&
            b.y <= subjectBox.y + subjectBox.height,
        ).length;
      })
      .toBeGreaterThan(0);

    const subjectBadges = await findClosedShadowRects(page, "badge");
    const subjectBadge = subjectBadges.find(
      (b) =>
        b.x >= subjectBox.x &&
        b.x <= subjectBox.x + subjectBox.width &&
        b.y >= subjectBox.y &&
        b.y <= subjectBox.y + subjectBox.height,
    )!;
    // Vertically centered inside #subject with 6px right inset.
    expect(
      Math.abs(subjectBadge.right - (subjectBox.x + subjectBox.width - 6)),
    ).toBeLessThanOrEqual(1);
    expect(
      Math.abs(subjectBadge.y - (subjectBox.y + subjectBox.height / 2)),
    ).toBeLessThanOrEqual(1);

    await page.mouse.click(subjectBadge.x, subjectBadge.y);
    await expect
      .poll(async () => (await findClosedShadowBoxes(page, "apply")).length)
      .toBeGreaterThan(0);
    const subjectPanelRects = await findClosedShadowRects(page, "panel");
    const subjectPanel = subjectPanelRects.find((p) => p.height > 0);
    expect(subjectPanel).toBeTruthy();
    expect(subjectPanel!.bottom).toBeLessThanOrEqual(subjectBox.y - 7);

    const subjectApplyBtns = await findClosedShadowBoxes(page, "apply");
    await page.mouse.click(subjectApplyBtns[0].x, subjectApplyBtns[0].y);
    await expect(subject).toHaveValue("Subject error");
    await expect(log).toHaveAttribute("data-last-target", "subject");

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

  test("flips tall tooltips above without overlap, repositions on scroll, and applies chips overlapping a neighbor squiggle", async ({
    extensionContext,
    extensionBackend,
    fixtureServer,
  }) => {
    const page = await extensionContext.newPage();
    await page.setViewportSize({ width: 900, height: 600 });

    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];
    const failedRequests: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("requestfailed", (req) => {
      const url = req.url();
      if (url.startsWith("http://127.0.0.1:8000/")) return;
      failedRequests.push(`${req.method()} ${url}: ${req.failure()?.errorText}`);
    });

    // 1. Near the viewport bottom, a tall wrapping tooltip must flip above the
    // anchor squiggle without overlapping it or clipping past the viewport.
    extensionBackend.setMatches([
      {
        token: "fliptypo",
        message: "Possible spelling mistake found.",
        replacements: [
          "test-replacement-one",
          "test-replacement-two",
          "test-three",
          "test-four",
        ],
        category: "TYPOS",
      },
    ]);

    await page.goto(`${fixtureServer.url}/field-page.html`);
    const notes = page.locator("#notes");
    await notes.evaluate((el) => {
      const ta = el as HTMLTextAreaElement;
      ta.style.position = "fixed";
      ta.style.left = "40px";
      ta.style.top = "495px";
      ta.style.width = "420px";
      ta.style.height = "80px";
      ta.style.padding = "12px";
      ta.style.font = "15px/22px system-ui, sans-serif";
      ta.value = "Check fliptypo here";
      ta.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await notes.click();

    const squiggles = page.locator("#lexicon-squiggle-layer .lexicon-squiggle");
    await expect(squiggles).toHaveCount(1);
    const sqBox = await squiggles.first().boundingBox();
    expect(sqBox).toBeTruthy();
    const anchorTop = sqBox!.y - 16;

    await page.mouse.move(sqBox!.x + sqBox!.width / 2, sqBox!.y - 4);
    await expect
      .poll(async () => (await findClosedShadowRects(page, "tooltip")).length)
      .toBe(1);

    const [flippedTip] = await findClosedShadowRects(page, "tooltip");
    expect(flippedTip.top).toBeGreaterThanOrEqual(8);
    expect(flippedTip.bottom).toBeLessThanOrEqual(600 - 8);
    expect(flippedTip.bottom).toBeLessThanOrEqual(anchorTop + 1);

    const flippedChips = await findClosedShadowRects(page, "chip");
    const firstChip = flippedChips.find((c) => c.text === "test-replacement-one");
    expect(firstChip).toBeTruthy();
    await page.mouse.click(firstChip!.x, firstChip!.y);
    await expect(notes).toHaveValue("Check test-replacement-one here");

    // 2. When a tooltip opens downward and a fix chip overlaps a squiggle on a
    // lower line, clicking the chip must apply the fix in both hover and pinned states.
    extensionBackend.setMatches([
      {
        token: "firsterr",
        message: "Possible spelling mistake found.",
        replacements: [
          "test-replacement-one",
          "test-replacement-two",
          "test-three",
          "test-four",
        ],
        category: "TYPOS",
      },
      {
        token: "secerr",
        message: "Second spelling issue.",
        replacements: ["second-fix"],
        category: "TYPOS",
      },
    ]);

    const triggerTwoLineCheck = async () => {
      await notes.evaluate((el) => {
        const ta = el as HTMLTextAreaElement;
        ta.style.top = "200px";
        ta.style.height = "180px";
        ta.value = "firsterr\n\n\nsecerr";
        ta.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await expect(squiggles).toHaveCount(2);
    };

    const findOverlappingChip = async (): Promise<CdpBoxRect | null> => {
      const box1 = await squiggles.nth(1).boundingBox();
      expect(box1).toBeTruthy();
      const neighborRect = {
        left: box1!.x,
        top: box1!.y - 16,
        right: box1!.x + box1!.width,
        bottom: box1!.y + box1!.height,
      };
      const chips = await findClosedShadowRects(page, "chip");
      return chips.find((chip) => rectsOverlap(chip, neighborRect)) || null;
    };

    // Unpinned hover -> move straight onto overlapping chip -> click.
    await triggerTwoLineCheck();
    const firstHoverBox = await squiggles.nth(0).boundingBox();
    expect(firstHoverBox).toBeTruthy();
    await page.mouse.move(
      firstHoverBox!.x + firstHoverBox!.width / 2,
      firstHoverBox!.y - 4,
    );
    let unpinnedChip: CdpBoxRect | null = null;
    await expect
      .poll(async () => {
        unpinnedChip = await findOverlappingChip();
        return Boolean(unpinnedChip);
      })
      .toBe(true);
    await page.mouse.click(unpinnedChip!.x, unpinnedChip!.y);
    await expect(notes).toHaveValue(`${unpinnedChip!.text}\n\n\nsecerr`);

    // Pinned click -> click overlapping chip on top of neighbor squiggle.
    await triggerTwoLineCheck();
    const firstPinBox = await squiggles.nth(0).boundingBox();
    expect(firstPinBox).toBeTruthy();
    await page.mouse.click(
      firstPinBox!.x + firstPinBox!.width / 2,
      firstPinBox!.y - 4,
    );
    let pinnedChip: CdpBoxRect | null = null;
    await expect
      .poll(async () => {
        pinnedChip = await findOverlappingChip();
        return Boolean(pinnedChip);
      })
      .toBe(true);
    await page.mouse.click(pinnedChip!.x, pinnedChip!.y);
    await expect(notes).toHaveValue(`${pinnedChip!.text}\n\n\nsecerr`);

    // 3. Same-match tooltip repositions after scrolling the page.
    extensionBackend.setMatches([
      {
        token: "scrollerr",
        message: "Scroll reposition issue.",
        replacements: ["scrolled"],
        category: "TYPOS",
      },
    ]);
    await notes.evaluate((el) => {
      document.body.style.minHeight = "1600px";
      const ta = el as HTMLTextAreaElement;
      ta.style.position = "absolute";
      ta.style.left = "40px";
      ta.style.top = "320px";
      ta.style.height = "120px";
      ta.value = "scrollerr";
      ta.dispatchEvent(new Event("input", { bubbles: true }));
    });
    let sqBefore: { x: number; y: number; width: number; height: number } | null = null;
    await expect
      .poll(async () => {
        if ((await squiggles.count()) !== 1) return false;
        const box = await squiggles.first().boundingBox();
        if (!box || box.y < 320 || box.y > 380) return false;
        sqBefore = box;
        return true;
      })
      .toBe(true);
    await page.mouse.move(sqBefore!.x + sqBefore!.width / 2, sqBefore!.y - 4);
    await expect
      .poll(async () => (await findClosedShadowRects(page, "tooltip")).length)
      .toBe(1);
    const [tipBefore] = await findClosedShadowRects(page, "tooltip");

    await page.evaluate(() => window.scrollTo({ top: 140, behavior: "instant" }));
    let sqAfter: { x: number; y: number; width: number; height: number } | null = null;
    await expect
      .poll(async () => {
        sqAfter = await squiggles.first().boundingBox();
        return sqAfter ? Math.abs(sqAfter.y - (sqBefore!.y - 140)) <= 2 : false;
      })
      .toBe(true);
    await page.mouse.move(sqAfter!.x + sqAfter!.width / 2, sqAfter!.y - 4);
    await expect
      .poll(
        async () => {
          const [tipAfter] = await findClosedShadowRects(page, "tooltip");
          if (!tipAfter) return false;
          return (
            Math.abs(tipBefore.top - tipAfter.top - (sqBefore!.y - sqAfter!.y)) <=
            2
          );
        },
        { timeout: 3_000 },
      )
      .toBe(true);

    // 4. Hovering the badge still reveals and enables .ai-trigger with host pointer-events: none.
    const notesBox = await notes.boundingBox();
    expect(notesBox).toBeTruthy();
    const badges = await findClosedShadowRects(page, "badge");
    const notesBadge = badges.find(
      (b) =>
        b.x >= notesBox!.x &&
        b.x <= notesBox!.x + notesBox!.width &&
        b.y >= notesBox!.y &&
        b.y <= notesBox!.y + notesBox!.height,
    );
    expect(notesBadge).toBeTruthy();
    await page.mouse.move(notesBadge!.x, notesBadge!.y);
    let trigger: CdpBoxRect | null = null;
    await expect
      .poll(async () => {
        const triggers = await findClosedShadowRects(page, "ai-trigger");
        trigger = triggers[0] || null;
        return Boolean(trigger);
      })
      .toBe(true);
    await page.mouse.click(trigger!.x, trigger!.y);
    await expect
      .poll(async () => (await findClosedShadowRects(page, "ai-controls")).length)
      .toBeGreaterThan(0);

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
    expect(failedRequests).toEqual([]);
  });

  test("clamps corner badge inside overflow:auto, overflow:hidden, and nested scroll containers, keeps it clickable, and hides when scrolled to a sliver or out of view", async ({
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
    await page.setViewportSize({ width: 900, height: 680 });
    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });

    const url = `${fixtureServer.url}/badge-clipping.html`;
    await extensionContext.route(url, (route) =>
      route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  body { margin: 0; padding: 20px; font: 14px/24px system-ui, sans-serif; }
  .wrap {
    width: 460px; height: 150px; overflow: auto;
    border: 2px solid #2563eb; margin-bottom: 18px;
  }
  .outer-hidden {
    width: 400px; height: 140px; overflow: hidden;
    border: 2px solid #7c3aed;
  }
  .inner-auto {
    width: 520px; height: 220px; overflow: auto;
    border: 2px solid #059669;
  }
  #ce-auto {
    width: 600px; min-height: 360px; padding: 12px;
  }
  #ta-auto {
    display: block; width: 520px; height: 280px; padding: 12px;
    box-sizing: border-box; resize: both;
  }
  #ce-nested {
    width: 560px; min-height: 340px; padding: 12px;
  }
  .spacer { height: 260px; }
</style>
</head>
<body>
  <div id="wrap-ce" class="wrap">
    <div id="ce-auto" contenteditable="true">Opening errror line inside tall and wide contenteditable.<div class="spacer"></div>Bottom line.</div>
    <div class="spacer"></div>
  </div>
  <div id="wrap-ta" class="wrap">
    <textarea id="ta-auto">Textarea errror line inside overflow container.</textarea>
  </div>
  <div id="outer-hidden" class="outer-hidden">
    <div id="inner-auto" class="inner-auto">
      <div id="ce-nested" contenteditable="true">Nested errror line inside overflow:auto within overflow:hidden.<div class="spacer"></div>Bottom nested line.</div>
    </div>
  </div>
</body>
</html>`,
      }),
    );

    const innerBox = async (selector: string) =>
      page.evaluate((sel) => {
        const el = document.querySelector(sel)!;
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        const bl = parseFloat(cs.borderLeftWidth) || 0;
        const bt = parseFloat(cs.borderTopWidth) || 0;
        return {
          left: r.left + bl,
          top: r.top + bt,
          right: r.left + bl + el.clientWidth,
          bottom: r.top + bt + el.clientHeight,
        };
      }, selector);

    const badgeForRect = async (rect: {
      left: number;
      top: number;
      right: number;
      bottom: number;
    }): Promise<CdpBoxRect | null> => {
      const badges = await findClosedShadowRects(page, "badge");
      return (
        badges.find(
          (b) =>
            b.x >= rect.left &&
            b.x <= rect.right &&
            b.y >= rect.top &&
            b.y <= rect.bottom,
        ) || null
      );
    };

    const assertInside = (
      badge: CdpBoxRect,
      container: { left: number; top: number; right: number; bottom: number },
      clippedRight: boolean,
      clippedBottom: boolean,
    ) => {
      const padRight = clippedRight ? 4 : 0;
      const padBottom = clippedBottom ? 4 : 0;
      expect(badge.left).toBeGreaterThanOrEqual(container.left - 0.5);
      expect(badge.top).toBeGreaterThanOrEqual(container.top - 0.5);
      expect(badge.right).toBeLessThanOrEqual(container.right - padRight + 0.5);
      expect(badge.bottom).toBeLessThanOrEqual(container.bottom - padBottom + 0.5);
    };

    await page.goto(url);
    await page.locator("#ce-auto").click();
    await page.locator("#ta-auto").click();
    await page.locator("#ce-nested").click();
    // Playwright click() auto-scrolls each wrapper to the clicked corner; reset
    // to top-left so every field overflows its container on both axes.
    await page.evaluate(() => {
      for (const sel of ["#wrap-ce", "#wrap-ta", "#inner-auto"]) {
        const el = document.querySelector(sel)!;
        el.scrollTop = 0;
        el.scrollLeft = 0;
      }
    });
    await expect
      .poll(async () => (await findClosedShadowRects(page, "badge")).length)
      .toBe(3);

    // 1. contenteditable in overflow:auto at scrollTop=0, mid, horizontal scroll, near bottom, and sliver/hidden.
    const ceWrapInner = await innerBox("#wrap-ce");
    await expect
      .poll(async () => {
        const badge = await badgeForRect(ceWrapInner);
        return Boolean(
          badge &&
            badge.right <= ceWrapInner.right - 3.5 &&
            badge.bottom <= ceWrapInner.bottom - 3.5,
        );
      })
      .toBe(true);
    const ceBadge0 = (await badgeForRect(ceWrapInner))!;
    assertInside(ceBadge0, ceWrapInner, true, true);

    // Badge opens panel cleanly inside viewport and applies fix.
    await page.mouse.click(ceBadge0.x, ceBadge0.y);
    await expect
      .poll(async () => (await findClosedShadowRects(page, "panel")).length)
      .toBeGreaterThan(0);
    const [openPanel] = await findClosedShadowRects(page, "panel");
    expect(openPanel.top).toBeGreaterThanOrEqual(0);
    expect(openPanel.bottom).toBeLessThanOrEqual(680);
    expect(openPanel.left).toBeGreaterThanOrEqual(0);
    expect(openPanel.right).toBeLessThanOrEqual(900);
    // Close panel before scrolling.
    const closeBtns = await findClosedShadowRects(page, "close");
    await page.mouse.click(closeBtns[0].x, closeBtns[0].y);

    // Scroll mid-way + right.
    await page.evaluate(() => {
      const wrap = document.querySelector("#wrap-ce")!;
      wrap.scrollTop = 140;
      wrap.scrollLeft = 80;
    });
    await expect
      .poll(async () => {
        const badge = await badgeForRect(ceWrapInner);
        return Boolean(badge && badge.bottom <= ceWrapInner.bottom - 3.5);
      })
      .toBe(true);
    assertInside((await badgeForRect(ceWrapInner))!, ceWrapInner, true, true);

    // Scroll so only a 14px sliver of #ce-auto remains visible -> badge hides cleanly.
    await page.evaluate(() => {
      const wrap = document.querySelector("#wrap-ce")!;
      const ce = document.querySelector("#ce-auto") as HTMLElement;
      wrap.scrollLeft = 0;
      wrap.scrollTop = ce.offsetHeight - 14;
    });
    await expect
      .poll(async () => (await badgeForRect(ceWrapInner)) === null)
      .toBe(true);

    // Scroll back to top so #ce-auto is visible again -> badge reappears inside bounds.
    await page.evaluate(() => {
      document.querySelector("#wrap-ce")!.scrollTop = 0;
    });
    await expect
      .poll(async () => {
        const badge = await badgeForRect(ceWrapInner);
        return Boolean(
          badge &&
            badge.right <= ceWrapInner.right - 3.5 &&
            badge.bottom <= ceWrapInner.bottom - 3.5,
        );
      })
      .toBe(true);
    assertInside((await badgeForRect(ceWrapInner))!, ceWrapInner, true, true);

    // Collapse #wrap-ce to 0px height (full clip-out) -> badge hides, then expand back -> badge recovers inside bounds.
    await page.evaluate(() => {
      const wrap = document.querySelector("#wrap-ce") as HTMLElement;
      wrap.style.height = "0px";
      wrap.style.borderWidth = "0px";
    });
    await expect
      .poll(async () => (await badgeForRect(ceWrapInner)) === null)
      .toBe(true);

    await page.evaluate(() => {
      const wrap = document.querySelector("#wrap-ce") as HTMLElement;
      wrap.style.height = "150px";
      wrap.style.borderWidth = "2px";
    });
    await expect
      .poll(async () => {
        const badge = await badgeForRect(ceWrapInner);
        return Boolean(
          badge &&
            badge.right <= ceWrapInner.right - 3.5 &&
            badge.bottom <= ceWrapInner.bottom - 3.5,
        );
      })
      .toBe(true);
    assertInside((await badgeForRect(ceWrapInner))!, ceWrapInner, true, true);

    // 2. textarea in overflow:auto stays clamped and clickable.
    const taWrapInner = await innerBox("#wrap-ta");
    const taBadge = (await badgeForRect(taWrapInner))!;
    expect(taBadge).toBeTruthy();
    assertInside(taBadge, taWrapInner, true, true);

    // Scroll textarea wrapper to bottom so its corner is visible -> badge stays inside.
    await page.evaluate(() => {
      const wrap = document.querySelector("#wrap-ta")!;
      wrap.scrollTop = wrap.scrollHeight;
      wrap.scrollLeft = wrap.scrollWidth;
    });
    await expect
      .poll(async () => {
        const badge = await badgeForRect(taWrapInner);
        return Boolean(badge && badge.bottom <= taWrapInner.bottom + 0.5);
      })
      .toBe(true);
    assertInside((await badgeForRect(taWrapInner))!, taWrapInner, false, false);

    // 3. Nested overflow:auto inside overflow:hidden intersects both containers.
    const outerInner = await innerBox("#outer-hidden");
    const innerAuto = await innerBox("#inner-auto");
    const intersection = {
      left: Math.max(outerInner.left, innerAuto.left),
      top: Math.max(outerInner.top, innerAuto.top),
      right: Math.min(outerInner.right, innerAuto.right),
      bottom: Math.min(outerInner.bottom, innerAuto.bottom),
    };
    const nestedBadge = (await badgeForRect(intersection))!;
    expect(nestedBadge).toBeTruthy();
    assertInside(nestedBadge, intersection, true, true);

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("clips horizontally scrolled single-line input squiggles, scrolls off-screen match into view, and hides multi-line Tone tools", async ({
    extensionContext,
    extensionBackend,
    fixtureServer,
  }) => {
    extensionBackend.setMatches([
      {
        token: "starttt",
        message: "Leading typo.",
        replacements: ["Start"],
        category: "TYPOS",
      },
      {
        token: "enddd",
        message: "Trailing typo.",
        replacements: ["end"],
        category: "TYPOS",
      },
    ]);

    const page = await extensionContext.newPage();
    await page.setViewportSize({ width: 900, height: 600 });
    const url = `${fixtureServer.url}/single-line-scroll.html`;
    await extensionContext.route(url, (route) =>
      route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  body { margin: 0; padding: 260px 60px; font: 15px/1.4 system-ui, sans-serif; }
  #title {
    width: 280px;
    height: 38px;
    padding: 0 12px;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    font: 15px/1.2 system-ui, sans-serif;
    box-sizing: border-box;
  }
</style>
</head>
<body>
  <label for="title">Title</label>
  <input id="title" type="text" value="starttt wording in the middle of a very long single line heading right before enddd" />
</body>
</html>`,
      }),
    );

    const contentBox = async () =>
      page.evaluate(() => {
        const el = document.querySelector("#title")!;
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        const bl = parseFloat(cs.borderLeftWidth) || 0;
        const br = parseFloat(cs.borderRightWidth) || 0;
        const pl = parseFloat(cs.paddingLeft) || 0;
        const pr = parseFloat(cs.paddingRight) || 0;
        return {
          left: r.left + bl + pl,
          right: r.right - br - pr,
          top: r.top,
          bottom: r.bottom,
        };
      });

    await page.goto(url);
    const title = page.locator("#title");
    await title.focus();

    const squiggles = page.locator("#lexicon-squiggle-layer .lexicon-squiggle");
    // At scrollLeft=0, only the leading typo lies inside the 280px input box.
    await expect.poll(() => squiggles.count()).toBe(1);
    const bounds = await contentBox();
    const firstBox = (await squiggles.first().boundingBox())!;
    expect(firstBox.x).toBeGreaterThanOrEqual(bounds.left - 0.5);
    expect(firstBox.x + firstBox.width).toBeLessThanOrEqual(bounds.right + 0.5);

    // Click the badge, open panel, and click the second match row to scroll horizontally.
    const [badge] = await findClosedShadowRects(page, "badge");
    expect(badge).toBeTruthy();
    await page.mouse.click(badge.x, badge.y);
    await expect
      .poll(async () => (await findClosedShadowRects(page, "row")).length)
      .toBe(2);
    const rows = await findClosedShadowRects(page, "row");
    await page.mouse.click(rows[1].x, rows[1].y);

    await expect
      .poll(async () => title.evaluate((el) => (el as HTMLInputElement).scrollLeft))
      .toBeGreaterThan(0);
    await expect
      .poll(async () => {
        const count = await squiggles.count();
        if (count < 1) return false;
        for (let i = 0; i < count; i++) {
          const box = await squiggles.nth(i).boundingBox();
          if (
            !box ||
            box.x < bounds.left - 0.5 ||
            box.x + box.width > bounds.right + 0.5
          ) {
            return false;
          }
        }
        return true;
      })
      .toBe(true);

    // Verify AI Tone menu hides multi-line structure tools for single-line input.
    const closeBtns = await findClosedShadowRects(page, "close");
    await page.mouse.click(closeBtns[0].x, closeBtns[0].y);
    await page.mouse.move(badge.x, badge.y);
    let trigger: CdpBoxRect | null = null;
    await expect
      .poll(async () => {
        const triggers = await findClosedShadowRects(page, "ai-trigger");
        trigger = triggers[0] || null;
        return Boolean(trigger);
      })
      .toBe(true);
    await page.mouse.click(trigger!.x, trigger!.y);
    await expect
      .poll(async () => (await findClosedShadowRects(page, "ai-controls")).length)
      .toBeGreaterThan(0);

    const cdp = await page.context().newCDPSession(page);
    try {
      const { root } = (await cdp.send("DOM.getDocument", {
        depth: -1,
        pierce: true,
      })) as { root: CdpNode };
      const optionValues: string[] = [];
      const walk = (node: CdpNode, inShadow: boolean) => {
        if (inShadow && node.nodeName === "OPTION") {
          const attrs = node.attributes || [];
          for (let i = 0; i + 1 < attrs.length; i += 2) {
            if (attrs[i] === "value") optionValues.push(attrs[i + 1]);
          }
        }
        for (const sr of node.shadowRoots || []) walk(sr, true);
        for (const child of node.children || []) walk(child, inShadow);
      };
      walk(root, false);
      expect(optionValues).toContain("Rewrite");
      expect(optionValues).toContain("Friendly");
      expect(optionValues).toContain("Express in English");
      expect(optionValues).not.toContain("Summary");
      expect(optionValues).not.toContain("Key Points");
      expect(optionValues).not.toContain("List");
      expect(optionValues).not.toContain("Table");
    } finally {
      await cdp.detach().catch(() => {});
    }
  });

  test("updates a React-style controlled single-line input via the native HTMLInputElement value setter", async ({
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
    const url = `${fixtureServer.url}/controlled-input.html`;
    await extensionContext.route(url, (route) =>
      route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  body { margin: 0; padding: 120px 60px; font: 15px/1.4 system-ui, sans-serif; }
  #react-subject { width: 420px; height: 38px; padding: 0 12px; box-sizing: border-box; }
</style>
</head>
<body>
  <input id="react-subject" type="text" />
  <div id="state-mirror"></div>
  <script>
    const input = document.getElementById("react-subject");
    const mirror = document.getElementById("state-mirror");
    const nativeDesc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
    let reactState = "Controlled errror title";
    let trackerValue = reactState;
    nativeDesc.set.call(input, reactState);
    mirror.textContent = reactState;
    // Emulate React's instance value setter updating _valueTracker on direct assignment.
    Object.defineProperty(input, "value", {
      get() {
        return nativeDesc.get.call(this);
      },
      set(next) {
        trackerValue = String(next);
        nativeDesc.set.call(this, next);
      },
    });
    input.addEventListener("input", () => {
      const current = nativeDesc.get.call(input);
      if (current === trackerValue) {
        // React ignores the event when the tracker already equals the value.
        nativeDesc.set.call(input, reactState);
        return;
      }
      trackerValue = current;
      reactState = current;
      mirror.textContent = reactState;
    });
  </script>
</body>
</html>`,
      }),
    );

    await page.goto(url);
    const input = page.locator("#react-subject");
    await input.focus();

    await expect
      .poll(async () => (await findClosedShadowBoxes(page, "badge")).length)
      .toBe(1);
    const [badge] = await findClosedShadowBoxes(page, "badge");
    await page.mouse.click(badge.x, badge.y);
    await expect
      .poll(async () => (await findClosedShadowBoxes(page, "apply")).length)
      .toBeGreaterThan(0);
    const [applyBtn] = await findClosedShadowBoxes(page, "apply");
    await page.mouse.click(applyBtn.x, applyBtn.y);

    await expect(page.locator("#state-mirror")).toHaveText("Controlled error title");
    await expect(input).toHaveValue("Controlled error title");
  });

  test("excludes sensitive, non-text, short, narrow, and revealed password inputs", async ({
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
    const url = `${fixtureServer.url}/sensitive-inputs.html`;
    await extensionContext.route(url, (route) =>
      route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  body { margin: 0; padding: 20px; font: 14px/1.4 system-ui, sans-serif; display: flex; flex-direction: column; gap: 6px; }
  input { width: 320px; height: 36px; box-sizing: border-box; }
  #narrow { width: 140px; }
  #tiny { height: 20px; }
</style>
</head>
<body>
  <input id="pw" type="password" value="SEN_PW errror" />
  <button id="toggle-pw" type="button">Show</button>
  <input id="email" type="email" value="SEN_EMAIL errror" />
  <input id="url" type="url" value="https://example.test/SEN_URL" />
  <input id="tel" type="tel" value="SEN_TEL errror" />
  <input id="num" type="number" value="12345" />
  <input id="search" type="search" value="SEN_SEARCH errror" />
  <input id="empty-type" type="" value="SEN_EMPTY_TYPE errror" />
  <input id="ro" type="text" readonly value="SEN_RO errror" />
  <input id="dis" type="text" disabled value="SEN_DIS errror" />
  <input id="aria-dis" type="text" aria-disabled="true" value="SEN_ARIA_DIS errror" />
  <input id="list-el" type="text" list="opts" value="SEN_LIST errror" />
  <datalist id="opts"><option value="alpha"></option></datalist>
  <input id="role-search" type="text" role="searchbox" value="SEN_ROLE_SEARCH errror" />
  <input id="role-combo" type="text" role="combobox" value="SEN_ROLE_COMBO errror" />
  <input id="ac-list" type="text" aria-autocomplete="list" value="SEN_AC_LIST errror" />
  <input id="im-num" type="text" inputmode="numeric" value="SEN_IM_NUM errror" />
  <input id="ac-otp" type="text" autocomplete="one-time-code" value="SEN_OTP errror" />
  <input id="ac-cc" type="text" autocomplete="section-billing cc-number" value="SEN_CC errror" />
  <input id="attr-api" type="text" name="api_key" value="SEN_API errror" />
  <input id="attr-pw" type="text" name="userPassword" value="SEN_USERPW errror" />
  <input id="attr-coupon" type="text" aria-label="Coupon code" value="SEN_COUPON errror" />
  <label for="lbl-secret">Password</label>
  <input id="lbl-secret" type="text" name="f9" value="SEN_LABEL_PW errror" />
  <form id="login-form">
    <input id="login-user" type="text" name="f1" value="SEN_FORM_USER errror" />
    <input id="login-pw" type="password" name="f2" value="SEN_FORM_PW errror" />
  </form>
  <input id="short-max" type="text" maxlength="6" value="SEN_MX" />
  <input id="narrow" type="text" value="SEN_NARROW errror" />
  <input id="tiny" type="text" value="SEN_TINY errror" />
  <input id="draft-title" type="text" value="Flip target errror line" />
  <div id="mount"></div>
  <script>
    document.getElementById("toggle-pw").addEventListener("click", () => {
      document.getElementById("pw").type = "text";
    });
    window.__mountAndRevealPassword = () => {
      const wrap = document.getElementById("mount");
      const el = document.createElement("input");
      el.id = "dyn-pw";
      el.type = "password";
      el.value = "SEN_DYN_PW errror";
      wrap.appendChild(el);
      el.type = "text";
    };
  </script>
</body>
</html>`,
      }),
    );

    await page.goto(url);

    // Wait for the eligible control (#draft-title) to be checked, proving the content script is live.
    const flipInput = page.locator("#draft-title");
    await flipInput.scrollIntoViewIfNeeded();
    await expect
      .poll(async () => {
        const flipBox = (await flipInput.boundingBox())!;
        const allBadges = await findClosedShadowRects(page, "badge");
        return allBadges.filter(
          (b) =>
            b.x >= flipBox.x &&
            b.x <= flipBox.x + flipBox.width &&
            b.y >= flipBox.y &&
            b.y <= flipBox.y + flipBox.height,
        ).length;
      })
      .toBe(1);

    // Flip the previously eligible text input to password and confirm badge/squiggles vanish immediately.
    await page.evaluate(() => {
      (document.getElementById("draft-title") as HTMLInputElement).type = "password";
    });
    await expect
      .poll(async () => (await findClosedShadowRects(page, "badge")).length)
      .toBe(0);
    await expect(
      page.locator("#lexicon-squiggle-layer .lexicon-squiggle"),
    ).toHaveCount(0);

    // Reveal the password field and dynamically mount+reveal another password field.
    await page.click("#toggle-pw");
    await page.evaluate(() => {
      (window as unknown as { __mountAndRevealPassword: () => void }).__mountAndRevealPassword();
    });

    // Focus sensitive inputs and trigger Alt+Shift+L.
    for (const sel of [
      "#pw",
      "#dyn-pw",
      "#email",
      "#search",
      "#empty-type",
      "#list-el",
      "#attr-api",
      "#attr-pw",
      "#login-user",
      "#short-max",
      "#narrow",
      "#tiny",
    ]) {
      await page.locator(sel).focus();
      await page.keyboard.press("Alt+Shift+L");
    }
    await page.waitForTimeout(900);

    const checked = extensionBackend.requests
      .filter((req) => req.path === "/grammar/check" && req.body)
      .map((req) => String(req.body!.text));
    for (const text of checked) {
      expect(text).not.toContain("SEN_");
    }
    expect(await findClosedShadowRects(page, "badge")).toHaveLength(0);
    expect(
      await page.locator("#lexicon-squiggle-layer .lexicon-squiggle").count(),
    ).toBe(0);
  });

  test("excludes form=id, open shadow-root, and multiline fields in small auth forms without blocking multi-field or standalone editors", async ({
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
    const url = `${fixtureServer.url}/auth-form-boundaries.html`;
    await extensionContext.route(url, (route) =>
      route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  body { margin: 0; padding: 20px; font: 14px/1.4 system-ui, sans-serif; display: flex; flex-direction: column; gap: 8px; }
  input, textarea, [contenteditable="true"] { width: 320px; min-height: 36px; box-sizing: border-box; display: block; }
  textarea { height: 60px; }
</style>
</head>
<body>
  <form id="ext-login">
    <input id="ext-user" type="text" name="f1" value="SEN_EXT_USER errror" />
  </form>
  <input id="ext-pw" type="password" form="ext-login" name="f2" value="SEN_EXT_PW errror" />

  <form id="shadow-login">
    <input id="shadow-sibling-user" type="text" name="f3" value="SEN_SH_SIB errror" />
    <div id="shadow-pw-host"></div>
  </form>

  <form id="shadow-user-login">
    <div id="shadow-user-host"></div>
    <input id="shadow-user-pw" type="password" name="f4" value="SEN_SH_PW errror" />
  </form>

  <div id="formless-auth-host"></div>

  <form id="ta-login">
    <input type="password" name="f5" value="SEN_TA_PW errror" />
    <textarea id="ta-auth">SEN_TA_AUTH errror</textarea>
  </form>

  <form id="ce-login">
    <input type="password" name="f6" value="SEN_CE_PW errror" />
    <div id="ce-auth" contenteditable="true">SEN_CE_AUTH errror</div>
  </form>

  <form id="profile-form">
    <input type="text" name="display" value="Display name" />
    <input type="email" name="email" value="a@example.test" />
    <input type="password" name="pw" value="SEN_PROF_PW" />
    <textarea id="profile-bio">Profile errror line</textarea>
  </form>

  <textarea id="outside-notes">Standalone errror line</textarea>
  <script>
    const pwHost = document.getElementById("shadow-pw-host");
    const pwRoot = pwHost.attachShadow({ mode: "open" });
    pwRoot.innerHTML = '<input id="shadow-pw-inner" type="password" value="SEN_SH_INNER_PW errror" style="width:320px;height:36px" />';

    const userHost = document.getElementById("shadow-user-host");
    const userRoot = userHost.attachShadow({ mode: "open" });
    userRoot.innerHTML = '<input id="shadow-user-inner" type="text" name="f7" value="SEN_SH_INNER_USER errror" style="width:320px;height:36px" />';

    const cardHost = document.getElementById("formless-auth-host");
    const cardRoot = cardHost.attachShadow({ mode: "open" });
    cardRoot.innerHTML = '<input id="card-user" type="text" name="f8" value="SEN_CARD_USER errror" style="width:320px;height:36px" /><input id="card-pw" type="password" name="f9" value="SEN_CARD_PW errror" style="width:320px;height:36px" />';
  </script>
</body>
</html>`,
      }),
    );

    await page.goto(url);

    // Wait for both eligible multi-field and standalone textareas to be checked.
    await expect
      .poll(() =>
        extensionBackend.requests
          .filter((req) => req.path === "/grammar/check" && req.body)
          .map((req) => String(req.body!.text)),
      )
      .toEqual(
        expect.arrayContaining(["Profile errror line", "Standalone errror line"]),
      );

    // Trigger Alt+Shift+L on every excluded auth field.
    for (const sel of [
      "#ext-user",
      "#shadow-sibling-user",
      "#shadow-user-inner",
      "#card-user",
      "#ta-auth",
      "#ce-auth",
    ]) {
      await page.locator(sel).focus();
      await page.keyboard.press("Alt+Shift+L");
    }
    await page.waitForTimeout(900);

    const checked = extensionBackend.requests
      .filter((req) => req.path === "/grammar/check" && req.body)
      .map((req) => String(req.body!.text));
    for (const text of checked) {
      expect(text).not.toContain("SEN_");
    }
  });

  test("discards in-flight grammar check when a single-line input becomes disabled or password mid-flight", async ({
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

    let releaseCheck: () => void = () => {};
    let markStarted: () => void = () => {};
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      releaseCheck = resolve;
    });

    await extensionContext.route("http://127.0.0.1:18000/grammar/check", async (route) => {
      if (route.request().method() !== "POST") {
        await route.fallback();
        return;
      }
      markStarted();
      await gate;
      await route.fallback();
    });

    const page = await extensionContext.newPage();
    const url = `${fixtureServer.url}/inflight-exclude.html`;
    await extensionContext.route(url, (route) =>
      route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: `<!doctype html>
<html>
<head><meta charset="utf-8" /><style>input{width:380px;height:38px;box-sizing:border-box}</style></head>
<body>
  <input id="subject-race" type="text" value="Inflight errror check line" />
</body>
</html>`,
      }),
    );

    await page.goto(url);
    await page.locator("#subject-race").focus();
    await started;

    // Mutate to password while /grammar/check is still in flight.
    await page.evaluate(() => {
      (document.getElementById("subject-race") as HTMLInputElement).type = "password";
    });
    releaseCheck();
    await page.waitForTimeout(400);

    expect(await findClosedShadowRects(page, "badge")).toHaveLength(0);
    expect(
      await page.locator("#lexicon-squiggle-layer .lexicon-squiggle").count(),
    ).toBe(0);
  });

  test("hides and clips textarea squiggles when scrolled inside an overflow:auto container", async ({
    extensionContext,
    extensionBackend,
    fixtureServer,
  }) => {
    extensionBackend.setMatches([
      {
        token: "errror",
        message: "Possible spelling mistake.",
        replacements: ["error"],
        category: "TYPOS",
      },
    ]);
    const page = await extensionContext.newPage();
    const url = `${fixtureServer.url}/overflow-squiggle-clip.html`;
    await extensionContext.route(url, (route) =>
      route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: `<!doctype html>
<html>
<head><meta charset="utf-8" /><style>
  body { margin: 0; padding: 20px; font: 14px/24px system-ui, sans-serif; }
  #scroll-wrap { width: 420px; height: 120px; overflow: auto; border: 2px solid #2563eb; }
  #ta-clipped { display: block; width: 380px; height: 280px; padding: 12px; box-sizing: border-box; font: 14px/24px system-ui, sans-serif; }
</style></head>
<body>
  <div id="scroll-wrap">
    <textarea id="ta-clipped">Opening errror line inside an overflow container.</textarea>
    <div style="height: 220px"></div>
  </div>
</body>
</html>`,
      }),
    );

    await page.goto(url);
    await page.locator("#ta-clipped").focus();
    const squiggles = page.locator("#lexicon-squiggle-layer .lexicon-squiggle");
    await expect(squiggles).toHaveCount(1);

    const wrapBox = await page.evaluate(() => {
      const el = document.getElementById("scroll-wrap")!;
      const r = el.getBoundingClientRect();
      return { top: r.top + 2, bottom: r.top + 2 + el.clientHeight };
    });
    const initialSq = await squiggles.first().boundingBox();
    expect(initialSq).not.toBeNull();
    expect(initialSq!.y).toBeGreaterThanOrEqual(wrapBox.top);
    expect(initialSq!.y).toBeLessThanOrEqual(wrapBox.bottom);

    // Scroll container so the top line of the textarea leaves the clip box.
    await page.evaluate(() => {
      document.getElementById("scroll-wrap")!.scrollTop = 120;
    });
    await expect(squiggles).toHaveCount(0);

    // Scroll back to top and confirm the underline returns inside the container.
    await page.evaluate(() => {
      document.getElementById("scroll-wrap")!.scrollTop = 0;
    });
    await expect(squiggles).toHaveCount(1);
    const restoredSq = await squiggles.first().boundingBox();
    expect(restoredSq).not.toBeNull();
    expect(restoredSq!.y).toBeGreaterThanOrEqual(wrapBox.top);
    expect(restoredSq!.y).toBeLessThanOrEqual(wrapBox.bottom);
  });
});
