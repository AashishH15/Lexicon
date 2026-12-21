// @vitest-environment jsdom
import { act } from "react";
import React from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { resetUiZoomMock, subscribeMock } = vi.hoisted(() => ({
  resetUiZoomMock: vi.fn(),
  subscribeMock: vi.fn(),
}));

vi.mock("../uiZoom.js", () => ({
  resetUiZoom: resetUiZoomMock,
  subscribeUiZoom: subscribeMock,
}));

import UiZoomToast, { UI_ZOOM_TOAST_MS } from "../UiZoomToast.jsx";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe("UiZoomToast", () => {
  let container;
  let root;
  let listener;

  beforeEach(() => {
    vi.useFakeTimers();
    resetUiZoomMock.mockReset();
    subscribeMock.mockReset();
    subscribeMock.mockImplementation((callback) => {
      listener = callback;
      return () => {
        if (listener === callback) listener = null;
      };
    });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root.render(<UiZoomToast />);
    });
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    vi.useRealTimers();
  });

  const emitZoom = (detail) => {
    act(() => {
      listener(detail);
    });
  };

  const toast = () => container.querySelector('[data-testid="ui-zoom-toast"]');
  const announcer = () =>
    container.querySelector('[data-testid="ui-zoom-announcer"]');

  it("shows the percentage briefly and then removes the pill", () => {
    expect(toast()).toBeNull();
    expect(announcer().textContent).toBe("");

    emitZoom({ percent: 120, atMin: false, atMax: false });

    expect(toast()).not.toBeNull();
    expect(toast().textContent).toContain("120%");
    expect(toast().textContent).not.toContain("Maximum");
    expect(toast().textContent).not.toContain("Minimum");
    expect(announcer().textContent).toBe("Zoom 120 percent");

    act(() => {
      vi.advanceTimersByTime(UI_ZOOM_TOAST_MS - 1);
    });
    expect(toast()).not.toBeNull();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(toast()).toBeNull();
    expect(announcer().textContent).toBe("");
  });

  it("uses a magnifying-glass icon instead of a written Zoom label", () => {
    emitZoom({ percent: 120, atMin: false, atMax: false });

    expect(toast().textContent).not.toContain("Zoom");
    expect(toast().querySelectorAll("svg")).toHaveLength(2);
  });

  it("uses medium weight for the zoom percentage", () => {
    emitZoom({ percent: 120, atMin: false, atMax: false });

    const percent = toast().querySelector(".font-mono");
    expect(percent.className).toContain("font-medium");
    expect(percent.className).not.toContain("font-semibold");
  });

  it("updates in place across zoom changes and keeps Reset focus", () => {
    emitZoom({ percent: 120, atMin: false, atMax: false });
    const pill = toast();
    const resetButton = container.querySelector(
      'button[aria-label="Reset zoom to 100%"]',
    );

    act(() => {
      resetButton.focus();
    });
    expect(document.activeElement).toBe(resetButton);

    emitZoom({ percent: 130, atMin: false, atMax: false });

    expect(toast()).toBe(pill);
    expect(toast().textContent).toContain("130%");
    expect(resetButton.isConnected).toBe(true);
    expect(document.activeElement).toBe(resetButton);
  });

  it("labels the maximum and minimum caps", () => {
    emitZoom({ percent: 300, atMin: false, atMax: true });
    expect(toast().textContent).toContain("300%");
    expect(toast().textContent).toContain("Maximum");
    expect(announcer().textContent).toBe("Zoom 300 percent, maximum");

    emitZoom({ percent: 50, atMin: true, atMax: false });
    expect(toast().textContent).toContain("50%");
    expect(toast().textContent).toContain("Minimum");
    expect(announcer().textContent).toBe("Zoom 50 percent, minimum");
  });

  it("offers an accessible Reset button that resets zoom and refreshes the pill", () => {
    emitZoom({ percent: 220, atMin: false, atMax: false });
    const resetButton = container.querySelector(
      'button[aria-label="Reset zoom to 100%"]',
    );
    expect(resetButton).not.toBeNull();
    expect(resetButton.textContent.trim()).toBe("Reset");
    expect(resetButton.closest('[aria-hidden="true"]')).toBeNull();

    act(() => {
      resetButton.click();
    });
    expect(resetUiZoomMock).toHaveBeenCalledTimes(1);

    emitZoom({ percent: 100, atMin: false, atMax: false });
    expect(toast().textContent).toContain("100%");
    expect(toast().textContent).not.toContain("Maximum");
    expect(toast().textContent).not.toContain("Minimum");
    expect(announcer().textContent).toBe("Zoom 100 percent");
  });

  it("keeps the pill up while hovered and restarts its lifetime after leaving", () => {
    emitZoom({ percent: 120, atMin: false, atMax: false });
    const pill = toast();

    act(() => {
      vi.advanceTimersByTime(1000);
      pill.dispatchEvent(
        new MouseEvent("pointerover", { bubbles: true, relatedTarget: document.body }),
      );
    });
    expect(toast()).not.toBeNull();
    expect(toast().getAttribute("data-closing")).not.toBe("true");

    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(toast()).not.toBeNull();
    expect(toast().getAttribute("data-closing")).not.toBe("true");

    act(() => {
      toast().dispatchEvent(
        new MouseEvent("pointerout", { bubbles: true, relatedTarget: document.body }),
      );
    });
    act(() => {
      vi.advanceTimersByTime(UI_ZOOM_TOAST_MS - 1);
    });
    expect(toast()).not.toBeNull();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(toast()).toBeNull();
  });

  it("keeps the pill up and restarts its timer when zoom changes again", () => {
    emitZoom({ percent: 110, atMin: false, atMax: false });
    act(() => {
      vi.advanceTimersByTime(800);
    });

    emitZoom({ percent: 120, atMin: false, atMax: false });
    expect(toast().textContent).toContain("120%");

    act(() => {
      vi.advanceTimersByTime(800);
    });
    expect(toast()).not.toBeNull();

    act(() => {
      vi.advanceTimersByTime(UI_ZOOM_TOAST_MS);
    });
    expect(toast()).toBeNull();
  });
});
