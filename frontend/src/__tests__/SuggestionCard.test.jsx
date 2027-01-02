// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SuggestionCard from "../SuggestionCard.jsx";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let container;
let root;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  vi.clearAllMocks();
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
});

function makeMatch(overrides = {}) {
  return {
    id: "m1",
    category: "Typos",
    message: "Possible spelling mistake found.",
    original: "errror",
    replacements: ["error"],
    ...overrides,
  };
}

function renderCard(matchOverrides = {}, propOverrides = {}) {
  const props = {
    match: makeMatch(matchOverrides),
    index: 0,
    active: false,
    folding: false,
    foldDelay: 0,
    onApply: vi.fn(),
    onDismiss: vi.fn(),
    onAddToDictionary: vi.fn(),
    onLocate: vi.fn(),
    onAiRewrite: null,
    ...propOverrides,
  };

  act(() => {
    root.render(
      <ul>
        <SuggestionCard {...props} />
      </ul>,
    );
  });

  return props;
}

describe("SuggestionCard match identity", () => {
  it("clears the slide-out state when the card receives a different match", () => {
    renderCard({ id: "m1" });
    act(() => {
      container.querySelector("button[aria-label='Dismiss suggestion']").click();
    });
    expect(container.querySelector("li").className).toContain("lex-card-slide-out");

    renderCard({ id: "m2", original: "teh", replacements: ["the"] });
    expect(container.querySelector("li").className).not.toContain("lex-card-slide-out");
  });

  it("drops an AI rewrite that resolves after the card moved to a different match", async () => {
    let resolveRewrite;
    const onAiRewrite = vi.fn(
      () => new Promise((resolve) => {
        resolveRewrite = resolve;
      }),
    );
    const prose = {
      category: "Prose Style",
      message: "Wordy sentence.",
      replacements: [],
    };
    renderCard({ ...prose, id: "m1", sentence: "First sentence." }, { onAiRewrite });
    act(() => {
      container
        .querySelector("button[aria-label='Rewrite prose suggestion with Lex']")
        .click();
    });

    renderCard({ ...prose, id: "m2", sentence: "Second sentence." }, { onAiRewrite });
    await act(async () => {
      resolveRewrite("Rewrite of the first sentence.");
    });

    expect(container.textContent).not.toContain("Rewrite of the first sentence.");
    expect(
      container.querySelector("button[aria-label='Rewrite prose suggestion with Lex']").disabled,
    ).toBe(false);
  });
});

describe("SuggestionCard Add to Dictionary button", () => {
  it("renders a visible full-width secondary button outside the primary action row", () => {
    renderCard();

    const button = Array.from(container.querySelectorAll("button")).find(
      (el) => el.textContent.trim() === "Add to Dictionary",
    );
    expect(button).toBeTruthy();

    const primaryRow = container.querySelector(".lex-suggestion-actions");
    expect(primaryRow).not.toBe(null);
    expect(primaryRow.contains(button)).toBe(false);

    expect(button.getAttribute("type")).toBe("button");
    expect(button.getAttribute("aria-label")).toBe(null);
    expect(button.getAttribute("title")).toBe(null);
    expect(button.classList.contains("w-full")).toBe(true);
    expect(button.classList.contains("border")).toBe(true);
    expect(button.classList.contains("border-hairline")).toBe(true);
    expect(button.classList.contains("bg-transparent")).toBe(true);
    expect(button.classList.contains("focus-visible:ring-ink")).toBe(true);

    const icon = button.querySelector("svg");
    expect(icon).not.toBe(null);
    expect(icon.getAttribute("aria-hidden")).toBe("true");

    expect(primaryRow.querySelector("button[aria-label='Accept replacement']")).not.toBe(null);
    expect(primaryRow.querySelector("button[aria-label='Dismiss suggestion']")).not.toBe(null);
  });

  it("keeps the existing visibility rules for grammar, noDictionary, and prose matches", () => {
    renderCard({ category: "Grammar", original: "They is", replacements: ["They are"] });
    const grammarButton = Array.from(container.querySelectorAll("button")).find(
      (el) => el.textContent.trim() === "Add to Dictionary",
    );
    expect(grammarButton).toBeTruthy();

    renderCard({
      category: "Deep Proofread",
      engine: "ai",
      noDictionary: true,
      original: "awkward phrasing",
      replacements: ["clear phrasing"],
    });
    const deepButton = Array.from(container.querySelectorAll("button")).find(
      (el) => el.textContent.trim() === "Add to Dictionary",
    );
    expect(deepButton).toBeUndefined();

    renderCard({
      category: "Prose Style",
      original: "very quickly",
      replacements: ["quickly"],
    });
    const proseButton = Array.from(container.querySelectorAll("button")).find(
      (el) => el.textContent.trim() === "Add to Dictionary",
    );
    expect(proseButton).toBeUndefined();

    renderCard({
      category: undefined,
      original: "teh",
      replacements: ["the"],
    });
    const missingCategoryButton = Array.from(container.querySelectorAll("button")).find(
      (el) => el.textContent.trim() === "Add to Dictionary",
    );
    expect(missingCategoryButton).toBeTruthy();

    renderCard({
      category: "Custom PROSE",
      original: "in order to",
      replacements: ["to"],
    });
    const mixedCaseProseButton = Array.from(container.querySelectorAll("button")).find(
      (el) => el.textContent.trim() === "Add to Dictionary",
    );
    expect(mixedCaseProseButton).toBeUndefined();
  });

  it("calls onAddToDictionary without triggering onLocate when clicked", () => {
    const props = renderCard();

    const button = Array.from(container.querySelectorAll("button")).find(
      (el) => el.textContent.trim() === "Add to Dictionary",
    );
    expect(button).toBeTruthy();

    act(() => {
      button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(props.onAddToDictionary).toHaveBeenCalledTimes(1);
    expect(props.onAddToDictionary).toHaveBeenCalledWith(props.match);
    expect(props.onLocate).not.toHaveBeenCalled();
  });
});
