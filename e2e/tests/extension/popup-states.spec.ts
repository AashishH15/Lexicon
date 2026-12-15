import {
  expect,
  findClosedShadowBoxes,
  test,
} from "../../fixtures/extension";

test.describe("Extension Popup Status & Site Controls", () => {
  test("verifies popup status transitions (idle, paused, no-connection, disabled), dictionary add, and the all-clear badge", async ({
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

    const targetUrl = `${fixtureServer.url}/field-page.html`;
    const fieldPage = await extensionContext.newPage();
    await fieldPage.goto(targetUrl);

    const notes = fieldPage.locator("#notes");
    await notes.click();
    await fieldPage.keyboard.type("Field has errror.");
    await expect(
      fieldPage.locator("#lexicon-squiggle-layer .lexicon-squiggle").first(),
    ).toBeVisible();

    // Open popup pointed at the field fixture tab
    const popup = await openPopupForUrl(targetUrl);
    const lexStatus = popup.locator("#lex-status");
    const statusText = popup.locator("#status");

    await expect(lexStatus).toHaveAttribute("data-lex-status", "idle");
    await expect(statusText).toContainText("Lex is ready.");
    await expect(popup.locator("#proofread-language")).toContainText("en-US");

    // Paused toggle -> disabled status
    const pauseBox = popup.locator("#pause-proofreading");
    await pauseBox.check();
    await expect(lexStatus).toHaveAttribute("data-lex-status", "disabled");
    await expect(popup.locator("#settings-status")).toContainText(
      "Proofreading is paused.",
    );
    await pauseBox.uncheck();
    await expect(lexStatus).toHaveAttribute("data-lex-status", "idle");

    // Backend disconnect -> no-connection status on fresh popup probe
    extensionBackend.setOffline(true);
    const offlinePopup = await openPopupForUrl(targetUrl);
    await expect(offlinePopup.locator("#lex-status")).toHaveAttribute(
      "data-lex-status",
      "no-connection",
    );
    await offlinePopup.close();
    extensionBackend.setOffline(false);

    // Dictionary add through popup persists via /dictionary/add
    await popup.locator("#dictionary-word").fill("customlexword");
    await popup.locator("#dictionary-add-button").click();
    await expect(popup.locator("#dictionary-list")).toContainText(
      "customlexword",
    );

    // Site-disable toggle -> suppresses squiggles on the target page
    const disableSite = popup.locator("#disable-site");
    await disableSite.check();
    await expect(lexStatus).toHaveAttribute("data-lex-status", "disabled");
    await expect(popup.locator("#settings-status")).toContainText(
      "Lexicon is disabled on this site.",
    );

    await fieldPage.reload();
    await fieldPage.locator("#notes").click();
    await fieldPage.keyboard.type("Another errror on disabled site");
    // No positive signal exists for "nothing rendered". Wait past the check debounce.
    await fieldPage.waitForTimeout(800);
    await expect(
      fieldPage.locator("#lexicon-squiggle-layer .lexicon-squiggle"),
    ).toHaveCount(0);

    // Re-enable site and confirm checking -> issues -> all-clear badge flow works again
    await disableSite.uncheck();
    await fieldPage.reload();
    await fieldPage.locator("#notes").click();
    await fieldPage.keyboard.type("No typos here");
    await expect
      .poll(
        async () =>
          (await findClosedShadowBoxes(fieldPage, "badge", "all-clear")).length,
      )
      .toBeGreaterThan(0);
    await expect(
      fieldPage.locator("#lexicon-squiggle-layer .lexicon-squiggle"),
    ).toHaveCount(0);
  });
});
