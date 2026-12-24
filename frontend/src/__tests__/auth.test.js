import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockInvoke } = vi.hoisted(() => ({
  mockInvoke: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: mockInvoke,
}));

import {
  createExtensionPairingCode,
  getAuthToken,
  getExtensionPairingStatus,
  request,
  restartBackend,
  revokeExtensionPairing,
  setAiPreference,
  setCachedAuthToken,
} from "../api.js";

describe("Frontend Auth & Bearer Token Management", () => {
  let fetchMock;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    setCachedAuthToken(null);
    mockInvoke.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    delete globalThis.window;
    setCachedAuthToken("test-token");
  });

  it("retrieves token via Tauri IPC when running inside Tauri", async () => {
    globalThis.window = { __TAURI_INTERNALS__: {} };
    mockInvoke.mockResolvedValueOnce("tauri-secret-token");

    const token = await getAuthToken();
    expect(token).toBe("tauri-secret-token");
    expect(mockInvoke).toHaveBeenCalledWith("get_auth_token");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not fall back to HTTP handshake when Tauri IPC fails", async () => {
    globalThis.window = { __TAURI_INTERNALS__: {} };
    vi.stubEnv("VITE_LEXICON_AUTH_TOKEN", "stale-build-token");
    mockInvoke.mockRejectedValueOnce(new Error("ipc unavailable"));

    const token = await getAuthToken();

    expect(token).toBeNull();
    expect(mockInvoke).toHaveBeenCalledWith("get_auth_token");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not fall back to HTTP handshake when Tauri IPC refresh fails", async () => {
    globalThis.window = { __TAURI_INTERNALS__: {} };
    setCachedAuthToken("cached-token");
    mockInvoke.mockRejectedValueOnce(new Error("ipc unavailable"));

    const token = await getAuthToken(true);

    expect(token).toBeNull();
    expect(mockInvoke).toHaveBeenCalledWith("get_auth_token", { refresh: true });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("retrieves token via HTTP handshake when running outside Tauri", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ ok: true, token: "handshake-secret-token" }),
    });

    const token = await getAuthToken();
    expect(token).toBe("handshake-secret-token");
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/auth/handshake"),
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("attaches Authorization Bearer header to protected endpoint requests", async () => {
    setCachedAuthToken("active-bearer-token");
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ ok: true }),
    });

    await request("/grammar/check", {
      method: "POST",
      body: JSON.stringify({ text: "Hello" }),
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toContain("/grammar/check");
    expect(options.headers["Authorization"]).toBe("Bearer active-bearer-token");
  });

  it("retries request on 401 by refreshing the auth token", async () => {
    setCachedAuthToken("expired-token");

    // First call to endpoint returns 401
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 401,
      json: async () => ({ detail: "Token expired" }),
    });
    // Handshake returns fresh token
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ ok: true, token: "refreshed-token" }),
    });
    // Retry call succeeds
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ ok: true, recovered: true }),
    });

    const response = await request("/grammar/check", {
      method: "POST",
      body: JSON.stringify({ text: "Retry test" }),
    });

    expect(response.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(3);

    // Call 1: with expired-token
    expect(fetchMock.mock.calls[0][1].headers["Authorization"]).toBe("Bearer expired-token");
    // Call 2: handshake
    expect(fetchMock.mock.calls[1][0]).toContain("/auth/handshake");
    // Call 3: retry with refreshed-token
    expect(fetchMock.mock.calls[2][1].headers["Authorization"]).toBe("Bearer refreshed-token");
  });

  it("forces Tauri IPC refresh on 401 and avoids caching failed retry token", async () => {
    globalThis.window = { __TAURI_INTERNALS__: {} };
    setCachedAuthToken("stale-tauri-token");
    mockInvoke
      .mockResolvedValueOnce(undefined) // ensure_backend
      .mockResolvedValueOnce("bad-refreshed-token") // 401 refresh attempt
      .mockResolvedValueOnce("recovered-token"); // next getAuthToken after failed retry

    fetchMock
      .mockResolvedValueOnce({
        ok: false,
        status: 401,
        json: async () => ({ detail: "Missing or invalid bearer token" }),
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 401,
        json: async () => ({ detail: "Still invalid" }),
      });

    const response = await request("/dictionary");
    expect(response.status).toBe(401);
    expect(mockInvoke).toHaveBeenCalledWith("get_auth_token", { refresh: true });
    expect(fetchMock.mock.calls[1][1].headers["Authorization"]).toBe("Bearer bad-refreshed-token");

    // Because retry also returned 401, the cache must stay cleared.
    const nextToken = await getAuthToken();
    expect(nextToken).toBe("recovered-token");
  });

  it("clears cached token and forces refresh in catch retry after backend restart", async () => {
    globalThis.window = { __TAURI_INTERNALS__: {} };
    setCachedAuthToken("dead-token-before-restart");
    mockInvoke
      .mockResolvedValueOnce(undefined) // initial ensure_backend
      .mockResolvedValueOnce(undefined) // recovery ensure_backend
      .mockResolvedValueOnce("token-after-restart"); // get_auth_token({ refresh: true })

    fetchMock
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ ok: true }),
      });

    const response = await request("/dictionary");
    expect(response.status).toBe(200);
    expect(mockInvoke).toHaveBeenCalledWith("get_auth_token", { refresh: true });
    expect(fetchMock.mock.calls[1][1].headers["Authorization"]).toBe("Bearer token-after-restart");
  });

  it("uses the desktop bearer token for extension pairing endpoints", async () => {
    setCachedAuthToken("desktop-pairing-token");
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ ok: true, paired: false }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ ok: true, code: "ABCD-EFGH", expires_in: 300 }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ ok: true, paired: false }),
      });

    await expect(getExtensionPairingStatus()).resolves.toEqual({
      ok: true,
      paired: false,
    });
    await expect(createExtensionPairingCode()).resolves.toEqual({
      ok: true,
      code: "ABCD-EFGH",
      expires_in: 300,
    });
    await expect(revokeExtensionPairing()).resolves.toEqual({
      ok: true,
      paired: false,
    });

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[0][0]).toContain("/extension/pairing");
    expect(fetchMock.mock.calls[0][1].method).toBeUndefined();
    expect(fetchMock.mock.calls[1][0]).toContain("/extension/pairing-code");
    expect(fetchMock.mock.calls[1][1]).toMatchObject({ method: "POST" });
    expect(fetchMock.mock.calls[2][0]).toContain("/extension/pairing");
    expect(fetchMock.mock.calls[2][1]).toMatchObject({ method: "DELETE" });
    for (const call of fetchMock.mock.calls) {
      expect(call[1].headers.Authorization).toBe(
        "Bearer desktop-pairing-token",
      );
    }
  });

  it("clears JS cached token on restartBackend in Tauri runtime", async () => {
    globalThis.window = { __TAURI_INTERNALS__: {} };
    setCachedAuthToken("token-before-restart");
    mockInvoke
      .mockResolvedValueOnce(undefined) // restart_backend
      .mockResolvedValueOnce("token-after-restart"); // get_auth_token

    await restartBackend();
    const token = await getAuthToken();

    expect(mockInvoke).toHaveBeenCalledWith("restart_backend");
    expect(mockInvoke).toHaveBeenCalledWith("get_auth_token");
    expect(token).toBe("token-after-restart");
  });

  it("sends lmstudio_url as null when omitted from setAiPreference", async () => {
    setCachedAuthToken("active-bearer-token");
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ backend: "bundled" }),
    });

    await setAiPreference("bundled", "2b");

    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.lmstudio_url).toBeNull();
  });
});
