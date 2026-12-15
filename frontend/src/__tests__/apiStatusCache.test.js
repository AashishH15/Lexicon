import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));

import { invoke } from "@tauri-apps/api/core";
import {
  deleteModel,
  getAiStatus,
  getAiStatusLite,
  invalidateAiStatus,
  setAiPreference,
  setProofreadingLanguage,
} from "../api.js";

function okJson(data) {
  return { ok: true, status: 200, json: async () => data };
}

let fetchMock;

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  invalidateAiStatus();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  delete globalThis.window;
  vi.mocked(invoke).mockReset();
});

describe("getAiStatus cache", () => {
  it("serves quick repeat callers from one probe", async () => {
    fetchMock.mockResolvedValue(okJson({ marker: "first" }));
    const first = await getAiStatus();
    const second = await getAiStatus();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(second).toBe(first);
  });

  it("shares one request between concurrent callers", async () => {
    fetchMock.mockResolvedValue(okJson({ marker: "shared" }));
    const [first, second] = await Promise.all([
      getAiStatus(),
      getAiStatus(),
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(second).toBe(first);
  });

  it("keeps answers for a minute, then probes again", async () => {
    vi.useFakeTimers();
    fetchMock.mockResolvedValue(okJson({ marker: "first" }));
    await getAiStatus();
    vi.advanceTimersByTime(30000);
    fetchMock.mockResolvedValue(okJson({ marker: "second" }));
    const cached = await getAiStatus();
    expect(cached.marker).toBe("first");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(31000);
    fetchMock.mockResolvedValue(okJson({ marker: "third" }));
    const fresh = await getAiStatus();
    expect(fresh.marker).toBe("third");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("reads live when force is set", async () => {
    fetchMock.mockResolvedValue(okJson({ marker: "first" }));
    await getAiStatus();
    fetchMock.mockResolvedValue(okJson({ marker: "live" }));
    const live = await getAiStatus({ force: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(live.marker).toBe("live");
  });

  it("does not keep a failed probe", async () => {
    fetchMock.mockRejectedValue(new Error("offline"));
    await expect(getAiStatus()).rejects.toThrow("offline");
    fetchMock.mockResolvedValue(okJson({ marker: "retry" }));
    const retry = await getAiStatus();
    expect(retry.marker).toBe("retry");
  });

  it("drops the cache on demand", async () => {
    fetchMock.mockResolvedValue(okJson({ marker: "first" }));
    await getAiStatus();
    invalidateAiStatus();
    fetchMock.mockResolvedValue(okJson({ marker: "second" }));
    await getAiStatus();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("ai status mutations", () => {
  it("saving prefs clears the cache", async () => {
    fetchMock.mockResolvedValueOnce(okJson({ marker: "first" }));
    await getAiStatus();
    fetchMock.mockResolvedValueOnce(okJson({ saved: true }));
    await setAiPreference("bundled", "quality");
    fetchMock.mockResolvedValueOnce(okJson({ marker: "second" }));
    const fresh = await getAiStatus();
    expect(fresh.marker).toBe("second");
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("deleting a model clears the cache", async () => {
    fetchMock.mockResolvedValueOnce(okJson({ marker: "first" }));
    await getAiStatus();
    fetchMock.mockResolvedValueOnce(okJson({ deleted: "0.8b" }));
    await deleteModel("0.8b");
    fetchMock.mockResolvedValueOnce(okJson({ marker: "second" }));
    const fresh = await getAiStatus();
    expect(fresh.marker).toBe("second");
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("a failed save keeps the cache", async () => {
    fetchMock.mockResolvedValueOnce(okJson({ marker: "first" }));
    await getAiStatus();
    fetchMock.mockRejectedValue(new Error("offline"));
    await expect(setAiPreference("bundled", "quality")).rejects.toThrow(
      "offline",
    );
    const callsAfterSave = fetchMock.mock.calls.length;
    const cached = await getAiStatus();
    expect(cached.marker).toBe("first");
    expect(fetchMock.mock.calls.length).toBe(callsAfterSave);
  });
});

describe("proofreading language", () => {
  it("posts the selected language", async () => {
    fetchMock.mockResolvedValue(okJson({ proofreading_language: "es" }));
    const saved = await setProofreadingLanguage("es");
    expect(saved.proofreading_language).toBe("es");
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toContain("/proofreading/language");
    expect(JSON.parse(options.body)).toEqual({ language: "es" });
  });
});

describe("getAiStatusLite passive status endpoint", () => {
  it("polls /ai/status/lite passively without overwriting full status cache", async () => {
    fetchMock.mockResolvedValueOnce(
      okJson({
        marker: "full",
        hardware: { recommended_tier: { key: "2b" } },
      }),
    );
    const full = await getAiStatus();
    expect(full.marker).toBe("full");

    globalThis.window = { __TAURI_INTERNALS__: {} };
    fetchMock.mockResolvedValueOnce(
      okJson({
        is_model_loaded: true,
        loaded_model_key: "2b",
      }),
    );

    const lite = await getAiStatusLite();
    expect(lite).toEqual({
      is_model_loaded: true,
      loaded_model_key: "2b",
    });

    const [liteUrl] = fetchMock.mock.calls[1];
    expect(liteUrl).toMatch(/\/ai\/status\/lite$/);
    expect(invoke).toHaveBeenCalledWith("ensure_backend", {
      touch_activity: false,
      touchActivity: false,
    });

    // Full getAiStatus cache must keep its richer hardware/tier fields intact
    const cachedFull = await getAiStatus();
    expect(cachedFull).toBe(full);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("throws when /ai/status/lite returns an error status", async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 503 });
    await expect(getAiStatusLite()).rejects.toThrow("503");
  });
});
