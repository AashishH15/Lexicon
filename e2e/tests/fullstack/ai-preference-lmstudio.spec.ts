import type { APIRequestContext } from "@playwright/test";
import { expect, test, type FullstackEnv } from "../../fixtures/fullstack";

async function fetchBearerToken(
  request: APIRequestContext,
  env: FullstackEnv,
): Promise<string> {
  const res = await request.post(`${env.backendUrl}/auth/handshake`, {
    headers: { Origin: env.frontendUrl },
  });
  expect(res.status()).toBe(200);
  return ((await res.json()) as { token: string }).token;
}

test("validates LM Studio URLs and clears the saved token when the URL changes", async ({
  request,
  fullstackEnv,
}) => {
  const headers = {
    Authorization: `Bearer ${await fetchBearerToken(request, fullstackEnv)}`,
  };
  const preferenceUrl = `${fullstackEnv.backendUrl}/ai/preference`;
  const previousRes = await request.get(preferenceUrl, { headers });
  expect(previousRes.status()).toBe(200);
  const previous = (await previousRes.json()) as {
    backend: string;
    model_key: string;
    ollama_model?: string;
    lmstudio_model?: string;
    lmstudio_url?: string;
    lmstudio_api_key_configured?: boolean;
    device?: string;
    limit_vram_offload?: boolean;
    proofreading_language?: string;
  };

  try {
    const initial = await request.post(preferenceUrl, {
      headers,
      data: {
        backend: "lmstudio",
        model_key: "2b",
        lmstudio_model: "qwen/qwen3-4b",
        lmstudio_url: "http://192.168.1.25:1234/api/v1/",
        lmstudio_api_key: "sk-e2e-secret",
      },
    });
    expect(initial.status()).toBe(200);
    const initialSaved = (await initial.json()) as Record<string, unknown>;
    expect(initialSaved.lmstudio_url).toBe("http://192.168.1.25:1234");
    expect(initialSaved.lmstudio_api_key_configured).toBe(true);
    expect(initialSaved.lmstudio_api_key).toBeUndefined();

    const invalid = await request.post(preferenceUrl, {
      headers,
      data: {
        backend: "lmstudio",
        model_key: "2b",
        lmstudio_url: "file:///etc/passwd",
      },
    });
    expect(invalid.status()).toBe(400);
    expect(await invalid.json()).toEqual({ error: "invalid_lmstudio_url" });

    const afterInvalid = await request.get(preferenceUrl, { headers });
    expect(afterInvalid.status()).toBe(200);
    const afterInvalidBody = (await afterInvalid.json()) as Record<
      string,
      unknown
    >;
    expect(afterInvalidBody.lmstudio_url).toBe("http://192.168.1.25:1234");
    expect(afterInvalidBody.lmstudio_api_key_configured).toBe(true);

    const changed = await request.post(preferenceUrl, {
      headers,
      data: {
        backend: "lmstudio",
        model_key: "2b",
        lmstudio_model: "qwen/qwen3-4b",
        lmstudio_url: "http://localhost:1234/",
        lmstudio_api_key: null,
      },
    });
    expect(changed.status()).toBe(200);
    const changedBody = (await changed.json()) as Record<string, unknown>;
    expect(changedBody.lmstudio_url).toBe("http://localhost:1234");
    expect(changedBody.lmstudio_api_key_configured).toBe(false);
    expect(changedBody.lmstudio_api_key).toBeUndefined();
  } finally {
    const restoreRes = await request.post(preferenceUrl, {
      headers,
      data: {
        backend: previous.backend,
        model_key: previous.model_key,
        ollama_model: previous.ollama_model ?? "",
        lmstudio_model: previous.lmstudio_model ?? "",
        lmstudio_url: previous.lmstudio_url ?? "",
        lmstudio_api_key: previous.lmstudio_api_key_configured ? null : "",
        device: previous.device,
        limit_vram_offload: previous.limit_vram_offload,
        proofreading_language: previous.proofreading_language,
      },
    });
    expect(restoreRes.status()).toBe(200);
  }
});
