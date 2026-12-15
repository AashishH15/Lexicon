import type { Page } from "@playwright/test";
import { importFile, openEditorReady, toolButton } from "../../fixtures/editor";
import { expect, test } from "../../fixtures/frontend";

interface ToolCase {
  name: string;
  /** Wording that only this tool's instruction contains (frontend/src/prompts.js). */
  promptSnippet: string;
  temperature: number;
  /** Rewrite-class tools open a diff popover. Structure tools render a result card. */
  kind: "rewrite" | "structure";
}

const TOOL_CASES: ToolCase[] = [
  { name: "Rewrite", promptSnippet: "improve clarity and flow", temperature: 0.5, kind: "rewrite" },
  { name: "Concise", promptSnippet: "to be more concise", temperature: 0.2, kind: "rewrite" },
  { name: "Friendly", promptSnippet: "warm and approachable", temperature: 0.6, kind: "rewrite" },
  { name: "Professional", promptSnippet: "polished and workplace-appropriate", temperature: 0.3, kind: "rewrite" },
  { name: "Academic", promptSnippet: "research paper or academic essay", temperature: 0.3, kind: "rewrite" },
  { name: "Formal", promptSnippet: "official letter or announcement", temperature: 0.3, kind: "rewrite" },
  { name: "Casual", promptSnippet: "like a text to a friend", temperature: 0.6, kind: "rewrite" },
  { name: "Playful", promptSnippet: "light and upbeat", temperature: 0.6, kind: "rewrite" },
  { name: "Empathetic", promptSnippet: "gentle and understanding", temperature: 0.6, kind: "rewrite" },
  { name: "Persuasive", promptSnippet: "confident and compelling", temperature: 0.6, kind: "rewrite" },
  { name: "Humorous", promptSnippet: "genuinely funny", temperature: 0.6, kind: "rewrite" },
  { name: "Summary", promptSnippet: "Summarize the text below in 2-4 sentences", temperature: 0.2, kind: "structure" },
  { name: "Key Points", promptSnippet: "Extract the most important points", temperature: 0.2, kind: "structure" },
  { name: "List", promptSnippet: "Reformat the text below as a Markdown bulleted list", temperature: 0.2, kind: "structure" },
  { name: "Table", promptSnippet: "Convert the text below into a Markdown table", temperature: 0.0, kind: "structure" },
];

const SOURCE_TEXT = "Draft sentence.";
// The panel shows "Preparing" until the model is warm, then "Generating".
const RUNNING_TEXT = /Generating your draft…|Preparing your draft…/;

/**
 * Holds every POST /transform until release() runs, then lets the shared mock answer it.
 * The shared mock only records a request after it handles it, so this keeps its own list.
 */
async function holdTransform(page: Page) {
  const bodies: Array<Record<string, unknown>> = [];
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/transform", async (route) => {
    const req = route.request();
    if (req.method() !== "POST") {
      await route.fallback();
      return;
    }
    bodies.push(req.postDataJSON());
    await gate;
    // A cancelled run aborts the page request before the gate opens, so fallback can reject.
    await route.fallback().catch(() => {});
  });
  return { bodies, release };
}

test.describe("AI tools send the right instruction and show the right result", () => {
  for (const tool of TOOL_CASES) {
    test(`${tool.name} sends its own prompt and temperature`, async ({
      page,
      viteServer,
      backendMocks,
    }) => {
      const editor = await openEditorReady(page, viteServer.url);
      await editor.click();
      await page.keyboard.type(SOURCE_TEXT);
      await toolButton(page, tool.name).click();

      await expect
        .poll(() => backendMocks.requests.filter((r) => r.path === "/transform").length)
        .toBe(1);
      const body = backendMocks.requests.find((r) => r.path === "/transform")!.body!;
      expect(String(body.prompt)).toContain(tool.promptSnippet);
      expect(String(body.prompt)).toContain("Output only the result");
      expect(body.text).toBe(SOURCE_TEXT);
      expect(body.temperature).toBe(tool.temperature);

      if (tool.kind === "rewrite") {
        await expect(page.locator('button[aria-label="Review suggestion"]')).toBeVisible();
        // Rewrite-class results change the draft only after the user applies them.
        await expect(editor).toContainText(SOURCE_TEXT);
        await expect(editor).not.toContainText("Improved:");
      } else {
        await expect(page.getByText(`Improved: ${SOURCE_TEXT}`)).toBeVisible();
        await page.locator('button[aria-label="Insert at top of draft"]').click();
        await expect(editor).toContainText(`Improved: ${SOURCE_TEXT}`);
        await expect(editor).toContainText(SOURCE_TEXT);
      }
    });
  }

  test("a selection is transformed on its own and replaced in place", async ({
    page,
    viteServer,
    backendMocks,
  }) => {
    const editor = await openEditorReady(page, viteServer.url);
    await editor.click();
    await page.keyboard.type("Keep this.");
    await page.keyboard.press("Enter");
    await page.keyboard.type("Change that.");
    // Shift+Home selects the whole second line without relying on word-boundary rules.
    await page.keyboard.press("Shift+Home");
    await toolButton(page, "Summary").click();

    await expect
      .poll(() => backendMocks.requests.filter((r) => r.path === "/transform").length)
      .toBe(1);
    const body = backendMocks.requests.find((r) => r.path === "/transform")!.body!;
    expect(body.text).toBe("Change that.");

    await page.locator('button[aria-label="Replace selection"]').click();
    await expect(editor).toContainText("Keep this.");
    await expect(editor).toContainText("Improved: Change that.");
    await expect(editor).not.toContainText(/Change that\.\s*Improved/);
  });

  test("clicking the active tool cancels the run and tells the backend", async ({
    page,
    viteServer,
    backendMocks,
  }) => {
    const hold = await holdTransform(page);
    const editor = await openEditorReady(page, viteServer.url);
    await editor.click();
    await page.keyboard.type(SOURCE_TEXT);
    const summary = toolButton(page, "Summary");
    await summary.click();

    await expect(page.getByText(RUNNING_TEXT)).toBeVisible();
    await expect.poll(() => hold.bodies.length).toBe(1);
    await summary.click();

    await expect(page.getByText(RUNNING_TEXT)).toHaveCount(0);
    await expect
      .poll(() => backendMocks.requests.filter((r) => r.path === "/transform/cancel").length)
      .toBe(1);
    const cancel = backendMocks.requests.find((r) => r.path === "/transform/cancel")!;
    expect(cancel.body?.request_id).toBeTruthy();
    expect(cancel.body?.request_id).toBe(hold.bodies[0].request_id);
    // A cancelled run leaves no partial card and gives the editor back.
    await expect(page.locator('button[aria-label="Insert at top of draft"]')).toHaveCount(0);
    await expect(editor).toHaveAttribute("contenteditable", "true");
    hold.release();
  });

  test("shows a clear error when the backend is unreachable", async ({
    page,
    viteServer,
    backendMocks,
  }) => {
    const editor = await openEditorReady(page, viteServer.url);
    await editor.click();
    await page.keyboard.type(SOURCE_TEXT);
    backendMocks.setOffline(true);
    await toolButton(page, "Summary").click();

    await expect(page.getByText("Summary couldn’t run")).toBeVisible();
    await expect(editor).toContainText(SOURCE_TEXT);
    await expect(editor).toHaveAttribute("contenteditable", "true");
  });

  test("splits a long draft into parts, shows progress and one card per part", async ({
    page,
    viteServer,
    backendMocks,
  }) => {
    const editor = await openEditorReady(page, viteServer.url);
    // Three 5,000-character paragraphs are about 1,250 tokens each. The chunk budget is 1,800.
    const paragraphs = ["alpha", "bravo", "charlie"].map((word) =>
      `${word} `.repeat(Math.ceil(5000 / (word.length + 1))).trim(),
    );
    await importFile(page, {
      name: "long.txt",
      mimeType: "text/plain",
      buffer: Buffer.from(paragraphs.join("\n\n"), "utf8"),
    });
    await expect(editor.locator("p")).toHaveCount(3);

    const hold = await holdTransform(page);
    await toolButton(page, "Summary").click();
    await expect(
      page.getByText("generating it in 3 parts may take a minute or two."),
    ).toBeVisible();
    await expect.poll(() => hold.bodies.length).toBe(1);
    expect(String(hold.bodies[0].text)).toContain("alpha");
    expect(String(hold.bodies[0].text)).not.toContain("bravo");
    hold.release();

    await expect(page.locator('button[aria-label="Insert at top of draft"]')).toHaveCount(3);
    for (const part of ["1/3", "2/3", "3/3"]) {
      await expect(page.getByText(`Summary · ${part}`)).toBeVisible();
    }
    const texts = backendMocks.requests
      .filter((r) => r.path === "/transform")
      .map((r) => String(r.body?.text));
    expect(texts).toHaveLength(3);
    expect(texts[1]).toContain("bravo");
    expect(texts[2]).toContain("charlie");
  });
});

test.describe("Deep Proofread", () => {
  test("sends deterministic model requests and cancels on demand", async ({
    page,
    viteServer,
    backendMocks,
  }) => {
    const hold = await holdTransform(page);
    const editor = await openEditorReady(page, viteServer.url);
    await editor.click();
    await page.keyboard.type("An errror and They is broken.");
    await toolButton(page, "Deep Proofread").click();

    await expect.poll(() => hold.bodies.length).toBeGreaterThan(0);
    expect(hold.bodies[0].temperature).toBe(0);
    expect(hold.bodies[0].max_tokens).toBe(256);
    expect(hold.bodies[0].request_id).toBeTruthy();

    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(page.getByRole("button", { name: "Cancel", exact: true })).toHaveCount(0);
    await expect
      .poll(() => backendMocks.requests.filter((r) => r.path === "/transform/cancel").length)
      .toBeGreaterThan(0);
    // Cancelling must keep the user's text unchanged.
    await expect(editor).toContainText("An errror and They is broken.");
    hold.release();
  });
});
