// @vitest-environment jsdom
import { act } from "react";
import React from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  LEFT_PANEL_COLLAPSE_QUERY,
  RIGHT_PANEL_COLLAPSE_QUERY,
  usePanelAutoCollapse,
} from "../responsivePanels.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function createMediaQueryList(query, initialMatches) {
  const listeners = new Set();
  return {
    media: query,
    matches: initialMatches,
    addEventListener(type, listener) {
      if (type === "change") listeners.add(listener);
    },
    removeEventListener(type, listener) {
      if (type === "change") listeners.delete(listener);
    },
    setMatches(nextMatches) {
      this.matches = nextMatches;
      listeners.forEach((listener) =>
        listener({ matches: nextMatches, media: query })
      );
    },
  };
}

function Probe() {
  const state = usePanelAutoCollapse();
  return (
    <output
      data-left={String(state.leftAutoCollapsed)}
      data-right={String(state.rightAutoCollapsed)}
    />
  );
}

describe("usePanelAutoCollapse", () => {
  let container;
  let root;
  let mediaQueries;
  let originalMatchMedia;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    originalMatchMedia = window.matchMedia;
    mediaQueries = new Map();
    window.matchMedia = vi.fn((query) => {
      if (!mediaQueries.has(query)) {
        mediaQueries.set(query, createMediaQueryList(query, false));
      }
      return mediaQueries.get(query);
    });
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    window.matchMedia = originalMatchMedia;
  });

  it("tracks the left and right collapse queries independently", () => {
    act(() => {
      root.render(<Probe />);
    });
    const output = container.querySelector("output");
    expect(output.getAttribute("data-left")).toBe("false");
    expect(output.getAttribute("data-right")).toBe("false");

    const left = mediaQueries.get(LEFT_PANEL_COLLAPSE_QUERY);
    const right = mediaQueries.get(RIGHT_PANEL_COLLAPSE_QUERY);
    expect(left).toBeTruthy();
    expect(right).toBeTruthy();

    act(() => {
      left.setMatches(true);
    });
    expect(output.getAttribute("data-left")).toBe("true");
    expect(output.getAttribute("data-right")).toBe("false");

    act(() => {
      right.setMatches(true);
    });
    expect(output.getAttribute("data-left")).toBe("true");
    expect(output.getAttribute("data-right")).toBe("true");

    act(() => {
      left.setMatches(false);
    });
    expect(output.getAttribute("data-left")).toBe("false");
    expect(output.getAttribute("data-right")).toBe("true");
  });

  it("keeps both panels in the wide tier when matchMedia is unavailable", () => {
    window.matchMedia = undefined;
    act(() => {
      root.render(<Probe />);
    });
    const output = container.querySelector("output");
    expect(output.getAttribute("data-left")).toBe("false");
    expect(output.getAttribute("data-right")).toBe("false");
  });
});
