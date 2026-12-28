// @vitest-environment jsdom
import { act } from "react";
import React from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import UpdateModal from "../UpdateModal.jsx";
import { openExternalUrl } from "../api.js";

vi.mock("../api.js", () => ({
  openExternalUrl: vi.fn(),
}));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe("UpdateModal release notes", () => {
  let container;
  let root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    delete window.__updateModalPwned;
  });

  function renderNotes(notes) {
    act(() => {
      root.render(
        <UpdateModal
          update={{ version: "1.2.3", body: notes }}
          onClose={vi.fn()}
          onInstall={vi.fn()}
        />
      );
    });
    return container.querySelector(".lex-release-notes");
  }

  it("renders headings, lists, paragraphs, code, and safe links", () => {
    const notes = [
      "# Release 1.2.3",
      "",
      "A paragraph with **bold** text and `inline code` and a [safe link](https://example.com/notes).",
      "",
      "- first item",
      "- second item",
      "",
      "1. first step",
      "2. second step",
      "",
      "```js",
      "const safe = true;",
      "```",
    ].join("\n");

    const notesEl = renderNotes(notes);

    expect(notesEl.querySelector("h1").textContent).toBe("Release 1.2.3");
    const paragraph = notesEl.querySelector("p");
    expect(paragraph.textContent).toContain("A paragraph with bold text");
    expect(paragraph.querySelector("strong").textContent).toBe("bold");
    expect(paragraph.querySelector("code").textContent).toBe("inline code");
    const link = paragraph.querySelector("a");
    expect(link.textContent).toBe("safe link");
    expect(link.getAttribute("href")).toBe("https://example.com/notes");
    expect(link.getAttribute("rel")).toContain("noopener");
    expect(notesEl.querySelectorAll("ul > li")).toHaveLength(2);
    expect(notesEl.querySelectorAll("ol > li")).toHaveLength(2);
    expect(notesEl.querySelector("pre code").textContent).toBe(
      "const safe = true;"
    );
  });

  it("does not render raw HTML or unsafe links from release notes", () => {
    const notes = [
      "# Heading",
      "",
      "Safe [http link](http://example.com/docs) and [bad link](javascript:alert(1)) and [mixed case](JaVaScRiPt:alert(2)) and [ftp link](ftp://example.com/file).",
      "",
      "![remote image](https://evil.example/pixel.png)",
      "",
      "<script>window.__updateModalPwned = true</script>",
      "",
      '<img src="https://evil.example/pixel.png" onerror="window.__updateModalPwned = true">',
      "",
      "<style>body { display: none; }</style>",
      "",
      '<a href="https://evil.example/raw">raw html link</a>',
    ].join("\n");

    const notesEl = renderNotes(notes);

    expect(notesEl.querySelector("h1").textContent).toBe("Heading");
    expect(notesEl.querySelector("script")).toBeNull();
    expect(notesEl.querySelector("img")).toBeNull();
    expect(notesEl.querySelector("style")).toBeNull();
    expect(notesEl.querySelector("[onerror]")).toBeNull();
    const links = Array.from(notesEl.querySelectorAll("a"));
    expect(links).toHaveLength(1);
    expect(links[0].textContent).toBe("http link");
    expect(links[0].getAttribute("href")).toBe("http://example.com/docs");
    expect(notesEl.querySelector('a[href^="javascript:"]')).toBeNull();
    expect(
      notesEl.querySelector('a[href="https://evil.example/raw"]')
    ).toBeNull();
    expect(notesEl.textContent).toContain("bad link");
    expect(notesEl.textContent).toContain("mixed case");
    expect(notesEl.textContent).toContain("ftp link");
    expect(window.__updateModalPwned).toBeUndefined();
  });

  it("prevents default navigation and routes safe links through openExternalUrl", () => {
    vi.clearAllMocks();
    const notesEl = renderNotes("See [release notes](https://example.com/notes).");
    const link = notesEl.querySelector("a");
    const event = new MouseEvent("click", { bubbles: true, cancelable: true });
    link.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
    expect(openExternalUrl).toHaveBeenCalledTimes(1);
    expect(openExternalUrl).toHaveBeenCalledWith("https://example.com/notes");

    vi.clearAllMocks();
    const auxEvent = new MouseEvent("auxclick", {
      bubbles: true,
      cancelable: true,
      button: 1,
    });
    link.dispatchEvent(auxEvent);

    expect(auxEvent.defaultPrevented).toBe(true);
    expect(openExternalUrl).toHaveBeenCalledTimes(1);
    expect(openExternalUrl).toHaveBeenCalledWith("https://example.com/notes");

    vi.clearAllMocks();
    const rightClickEvent = new MouseEvent("auxclick", {
      bubbles: true,
      cancelable: true,
      button: 2,
    });
    link.dispatchEvent(rightClickEvent);

    expect(rightClickEvent.defaultPrevented).toBe(false);
    expect(openExternalUrl).not.toHaveBeenCalled();
  });
});
