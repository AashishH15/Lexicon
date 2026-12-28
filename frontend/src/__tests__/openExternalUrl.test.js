// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openUrl } from "@tauri-apps/plugin-opener";
import { openExternalUrl } from "../api.js";

vi.mock("@tauri-apps/plugin-opener", () => ({
  openUrl: vi.fn(),
}));

describe("openExternalUrl", () => {
  let openSpy;

  beforeEach(() => {
    vi.clearAllMocks();
    openSpy = vi.spyOn(window, "open").mockImplementation(() => null);
    delete window.__TAURI_INTERNALS__;
  });

  afterEach(() => {
    openSpy.mockRestore();
    delete window.__TAURI_INTERNALS__;
  });

  it.each([
    "https://example.com/docs",
    "http://example.com/path",
    "mailto:support@example.com",
    "tel:+15551234567",
  ])("allows %s in web fallback and Tauri opener", async (url) => {
    await openExternalUrl(url);
    expect(openSpy).toHaveBeenCalledWith(url, "_blank", "noopener,noreferrer");

    openSpy.mockClear();
    window.__TAURI_INTERNALS__ = {};
    await openExternalUrl(url);
    expect(openUrl).toHaveBeenCalledWith(url);
    expect(openSpy).not.toHaveBeenCalled();
  });

  it.each([
    "javascript:alert(1)",
    "JaVaScRiPt:alert(1)",
    "vbscript:msgbox(1)",
    "data:text/html,<script>alert(1)</script>",
    "file:///etc/passwd",
    "/relative/path",
    "",
    "   ",
  ])("blocks unsafe or invalid url %j before openUrl or window.open", async (url) => {
    await openExternalUrl(url);
    expect(openSpy).not.toHaveBeenCalled();
    expect(openUrl).not.toHaveBeenCalled();

    window.__TAURI_INTERNALS__ = {};
    await openExternalUrl(url);
    expect(openUrl).not.toHaveBeenCalled();
    expect(openSpy).not.toHaveBeenCalled();
  });
});
