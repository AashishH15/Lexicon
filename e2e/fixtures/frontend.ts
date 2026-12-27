import { test as base, type Page } from "@playwright/test";
import { startViteServer, type ManagedServer } from "./servers";

export interface RecordedRequest {
  method: string;
  path: string;
  body: Record<string, unknown> | null;
}

export interface BackendMockOptions {
  offline?: boolean;
  dictionaryWords?: string[];
  modelKey?: string;
  modelsReady?: Record<string, boolean>;
  isModelLoaded?: boolean;
  onGrammarCheck?: (body: Record<string, unknown>) => unknown[];
  onTransform?: (body: Record<string, unknown>) => string | { text: string };
}

export interface BackendController {
  setOffline: (offline: boolean) => void;
  setModelsReady: (ready: Record<string, boolean>) => void;
  requests: RecordedRequest[];
}

export interface TauriWindowState {
  width: number;
  height: number;
  scaleFactor: number;
  maximized: boolean;
  fullscreen: boolean;
}

export interface TauriMockOptions {
  window?: Partial<TauriWindowState>;
}

export interface TauriMockController {
  invokes: Array<{ cmd: string; args: unknown }>;
  setWindowState(patch: Partial<TauriWindowState>): Promise<void>;
  emitWindowResize(patch?: Partial<TauriWindowState>): Promise<void>;
}

const DEFAULT_HARDWARE = {
  cpu: {
    name: "Playwright Virtual CPU",
    arch: "x86_64",
    features: ["x86_64", "AVX2"],
    compatible: true,
  },
  memory: { ram_gb: 32.0, vram_gb: 12.0 },
  gpu: {
    count: 1,
    name: "Virtual RTX GPU",
    vendor: "NVIDIA",
    vram_gb: 12.0,
    backend: "CUDA",
    device_id: 0,
    cuda_available: true,
    offload_supported: true,
    engine_supported: true,
    package_required: null,
    available_packages: [],
  },
  accelerators: { dedicated: [], integrated: [], npu: [] },
  device: "gpu",
  limit_vram_offload: true,
  recommended_tier: {
    key: "2b",
    label: "Standard",
    badge: "Recommended",
    reason: "Fits VRAM",
  },
};

export async function installBackendMocks(
  page: Page,
  options: BackendMockOptions = {},
): Promise<BackendController> {
  let offline = options.offline ?? false;
  let modelKey = options.modelKey ?? "2b";
  let isModelLoaded = options.isModelLoaded ?? false;
  let modelsReady = options.modelsReady ?? {
    "2b": true,
    "0.8b": true,
    quality: false,
  };
  let dictionaryWords = [...(options.dictionaryWords ?? [])];
  let dictionaryRevision = 1;
  let proofreadingLanguage = "en-US";
  const requests: RecordedRequest[] = [];
  // Simulated GGUF downloads. POST /model/download holds until the bytes finish
  // (or cancel), while GET /model/status and /ai/status.active_download advance.
  const MODEL_DOWNLOAD_BYTES = 100_000_000;
  const MODEL_DOWNLOAD_MS = 1_200;
  type ModelDl = {
    state: "idle" | "downloading" | "ready" | "cancelled" | "error";
    bytes_done: number;
    bytes_total: number;
    startedAt: number;
    cancel: boolean;
  };
  const modelDownloads: Record<string, ModelDl> = {};

  function activeDownload() {
    for (const [key, dl] of Object.entries(modelDownloads)) {
      if (dl.state === "downloading") {
        const elapsed = Date.now() - dl.startedAt;
        dl.bytes_done = Math.min(
          dl.bytes_total,
          Math.floor((dl.bytes_total * elapsed) / MODEL_DOWNLOAD_MS),
        );
        return {
          model_key: key,
          state: "downloading" as const,
          bytes_done: dl.bytes_done,
          bytes_total: dl.bytes_total,
          error: null,
        };
      }
    }
    return null;
  }

  function modelStatusPayload(key: string) {
    const dl = modelDownloads[key];
    if (dl?.state === "downloading") {
      const elapsed = Date.now() - dl.startedAt;
      dl.bytes_done = Math.min(
        dl.bytes_total,
        Math.floor((dl.bytes_total * elapsed) / MODEL_DOWNLOAD_MS),
      );
      return {
        state: "downloading",
        bytes_done: dl.bytes_done,
        bytes_total: dl.bytes_total,
        error: null,
      };
    }
    if (modelsReady[key] || dl?.state === "ready") {
      return {
        state: "ready",
        bytes_done: MODEL_DOWNLOAD_BYTES,
        bytes_total: MODEL_DOWNLOAD_BYTES,
        error: null,
      };
    }
    if (dl?.state === "cancelled") {
      return {
        state: "cancelled",
        bytes_done: dl.bytes_done,
        bytes_total: dl.bytes_total,
        error: null,
      };
    }
    return { state: "idle", bytes_done: 0, bytes_total: 0, error: null };
  }

  await page.route(
    (url) =>
      url.hostname === "127.0.0.1" &&
      (url.port === "8000" || url.port === "18000"),
    async (route) => {
      const req = route.request();
      const parsedUrl = new URL(req.url());
      const path = parsedUrl.pathname;
      const rawBody = req.postData();
      let body: Record<string, unknown> | null = null;
      if (rawBody) {
        try {
          body = JSON.parse(rawBody);
        } catch {
          body = null;
        }
      }
      requests.push({ method: req.method(), path, body });

      if (offline) {
        await route.abort("connectionrefused");
        return;
      }

      const origin = req.headers()["origin"] || "*";
      const corsHeaders = {
        "access-control-allow-origin": origin,
        "access-control-allow-methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
        "access-control-allow-headers": "Authorization, Content-Type",
        vary: "Origin",
      };

      if (req.method() === "OPTIONS") {
        await route.fulfill({ status: 204, headers: corsHeaders });
        return;
      }

      const json = (data: unknown, status = 200) =>
        route.fulfill({
          status,
          headers: corsHeaders,
          contentType: "application/json",
          body: JSON.stringify(data),
        });

      if (path === "/health") {
        await json({ status: "ok" });
        return;
      }
      if (path === "/auth/handshake") {
        await json({ ok: true, token: "e2e-mock-token" });
        return;
      }
      if (path === "/ai/status") {
        await json({
          ollama_available: false,
          ollama_models: [],
          lmstudio_available: false,
          lmstudio_models: [],
          lmstudio_loaded_models: [],
          lmstudio_server_available: false,
          lmstudio_auth_required: false,
          models_ready: modelsReady,
          model_key: modelKey,
          loaded_model_key: isModelLoaded ? modelKey : null,
          is_model_loaded: isModelLoaded,
          loaded_device: isModelLoaded ? "gpu" : null,
          preference: {
            backend: "bundled",
            model_key: modelKey,
            device: "gpu",
            limit_vram_offload: true,
            proofreading_language: proofreadingLanguage,
          },
          active_backend: "bundled",
          active_model_key: modelKey,
          upgrade_available: false,
          tier_upgrades: {},
          active_download: activeDownload(),
          active_gpu_download: null,
          hardware: DEFAULT_HARDWARE,
          gpu_info: {
            has_gpu: true,
            gpu_name: "Virtual RTX GPU",
            vram_gb: 12.0,
            recommended_tier: DEFAULT_HARDWARE.recommended_tier,
          },
        });
        return;
      }
      if (path === "/ai/status/lite") {
        await json({
          preference: {
            backend: "bundled",
            model_key: modelKey,
            device: "gpu",
            proofreading_language: proofreadingLanguage,
          },
          models_ready: modelsReady,
          model_key: modelKey,
          loaded_model_key: isModelLoaded ? modelKey : null,
          is_model_loaded: isModelLoaded,
          loaded_device: isModelLoaded ? "gpu" : null,
          ollama_available: false,
          lmstudio_available: false,
          active_backend: "bundled",
          active_model_key: modelKey,
        });
        return;
      }
      if (path === "/ai/hardware" || path === "/ai/hardware/settings") {
        await json(DEFAULT_HARDWARE);
        return;
      }
      if (path === "/ai/gpu/packages") {
        await json({ packages: [] });
        return;
      }
      if (path === "/ai/preference") {
        if (req.method() === "POST" && body?.model_key) {
          modelKey = String(body.model_key);
        }
        await json({
          backend: "bundled",
          model_key: modelKey,
          device: "gpu",
          proofreading_language: proofreadingLanguage,
        });
        return;
      }
      if (path === "/proofreading/language") {
        if (body?.language) proofreadingLanguage = String(body.language);
        await json({ proofreading_language: proofreadingLanguage });
        return;
      }
      if (path === "/dictionary") {
        await json({ words: dictionaryWords, revision: dictionaryRevision });
        return;
      }
      if (path === "/dictionary/add") {
        const w = String(body?.word || "").trim();
        if (w && !dictionaryWords.includes(w)) {
          dictionaryWords.push(w);
          dictionaryRevision += 1;
        }
        await json({ ok: true, words: dictionaryWords, revision: dictionaryRevision });
        return;
      }
      if (path === "/dictionary/remove") {
        const w = String(body?.word || "").trim();
        if (dictionaryWords.includes(w)) {
          dictionaryWords = dictionaryWords.filter((item) => item !== w);
          dictionaryRevision += 1;
        }
        await json({ ok: true, words: dictionaryWords, revision: dictionaryRevision });
        return;
      }
      if (path === "/grammar/check") {
        const payload = body || {};
        if (options.onGrammarCheck) {
          await json({ matches: options.onGrammarCheck(payload) });
          return;
        }
        const text = String(payload.text || "");
        const matches: unknown[] = [];
        const errIdx = text.indexOf("errror");
        if (errIdx >= 0) {
          matches.push({
            offset: errIdx,
            length: 6,
            message: "Possible spelling mistake found.",
            replacements: ["error"],
            category: "TYPOS",
          });
        }
        const isIdx = text.indexOf("They is");
        if (isIdx >= 0) {
          matches.push({
            offset: isIdx,
            length: 7,
            message: "Verb agreement error.",
            replacements: ["They are"],
            category: "GRAMMAR",
          });
        }
        await json({ matches });
        return;
      }
      if (path === "/transform") {
        const payload = body || {};
        if (options.onTransform) {
          const out = options.onTransform(payload);
          await json(typeof out === "string" ? { text: out } : out);
          return;
        }
        const prompt = String(payload.prompt || "");
        const text = String(payload.text || "");
        if (prompt.toLowerCase().includes("express") || prompt.includes('"tones"')) {
          await json({
            text: JSON.stringify({
              detectedLanguage: "Spanish",
              tones: {
                auto: "Natural English translation.",
                professional: "Professional English phrasing.",
                casual: "Casual English phrasing.",
                friendly: "Friendly English phrasing.",
                formal: "Formal English phrasing.",
                concise: "Concise English phrasing.",
              },
            }),
          });
          return;
        }
        if (prompt.toLowerCase().includes("continue") || prompt.toLowerCase().includes("next words")) {
          await json({
            text: text.includes("and clear structure.")
              ? " Further ideas follow."
              : " and clear structure.",
          });
          return;
        }
        await json({ text: `Improved: ${text}` });
        return;
      }
      if (path === "/model/status") {
        const key = parsedUrl.searchParams.get("key") || modelKey || "2b";
        await json(modelStatusPayload(key));
        return;
      }
      if (path === "/model/download") {
        const key = String(body?.model_key || modelKey || "2b");
        const dl: ModelDl = {
          state: "downloading",
          bytes_done: 0,
          bytes_total: MODEL_DOWNLOAD_BYTES,
          startedAt: Date.now(),
          cancel: false,
        };
        modelDownloads[key] = dl;
        // Hold until the simulated download finishes or the user cancels.
        // Status polls and /ai/status.active_download advance in parallel.
        while (!dl.cancel) {
          const elapsed = Date.now() - dl.startedAt;
          dl.bytes_done = Math.min(
            dl.bytes_total,
            Math.floor((dl.bytes_total * elapsed) / MODEL_DOWNLOAD_MS),
          );
          if (dl.bytes_done >= dl.bytes_total) {
            break;
          }
          await new Promise((r) => setTimeout(r, 80));
        }
        if (dl.cancel) {
          dl.state = "cancelled";
          await json({
            state: "cancelled",
            bytes_done: dl.bytes_done,
            bytes_total: dl.bytes_total,
            error: null,
          });
          return;
        }
        dl.state = "ready";
        dl.bytes_done = dl.bytes_total;
        modelsReady = { ...modelsReady, [key]: true };
        modelKey = key;
        await json({
          state: "ready",
          bytes_done: dl.bytes_total,
          bytes_total: dl.bytes_total,
          error: null,
        });
        return;
      }
      if (path === "/model/cancel") {
        const key = body?.model_key != null ? String(body.model_key) : null;
        if (key && modelDownloads[key]) {
          modelDownloads[key].cancel = true;
        } else {
          for (const dl of Object.values(modelDownloads)) {
            if (dl.state === "downloading") dl.cancel = true;
          }
        }
        await json({ cancelled: true, model_key: key });
        return;
      }
      if (path === "/model/delete") {
        const key = String(body?.model_key || "");
        if (!key) {
          await json({ error: "unknown_model" }, 400);
          return;
        }
        modelsReady = { ...modelsReady, [key]: false };
        modelDownloads[key] = {
          state: "idle",
          bytes_done: 0,
          bytes_total: 0,
          startedAt: 0,
          cancel: false,
        };
        if (isModelLoaded && modelKey === key) {
          isModelLoaded = false;
        }
        await json({ deleted: key });
        return;
      }
      if (path === "/ai/load") {
        isModelLoaded = true;
        await json({ loaded: true, model_key: modelKey, device: "gpu" });
        return;
      }
      if (path === "/ai/unload") {
        isModelLoaded = false;
        await json({ unloaded: "llm", loaded: false, model_key: null });
        return;
      }

      await json({ ok: true });
    },
  );

  // Stub optional third-party / external LLM ports cleanly so console stays noise-free.
  await page.route(
    (url) =>
      url.port === "11434" ||
      url.port === "1234" ||
      url.hostname === "api.github.com",
    (route) => route.abort(),
  );

  return {
    setOffline(next: boolean) {
      offline = next;
    },
    setModelsReady(next: Record<string, boolean>) {
      modelsReady = next;
    },
    requests,
  };
}

/** Opt-in Tauri IPC mock before page load (for Tauri-specific API / print flows). */
export async function mockTauriIpc(
  page: Page,
  overrides: Record<string, unknown> = {},
  options: TauriMockOptions = {},
): Promise<TauriMockController> {
  const invokes: Array<{ cmd: string; args: unknown }> = [];
  await page.exposeFunction("__lexiconRecordTauriInvoke", (cmd: string, args: unknown) => {
    invokes.push({ cmd, args });
  });

  await page.addInitScript(
    ({
      customResponses,
      initialWindow,
    }: {
      customResponses: Record<string, unknown>;
      initialWindow: Partial<TauriWindowState>;
    }) => {
      const callbacks = new Map<number, (payload: unknown) => void>();
      const eventListeners = new Map<
        number,
        { event: string; callbackId: number }
      >();
      let nextCbId = 1;
      let nextEventId = 1;
      const windowState: TauriWindowState = {
        width: 1280,
        height: 800,
        scaleFactor: 1,
        maximized: false,
        fullscreen: false,
        ...initialWindow,
      };
      const mockWindow = {
        setWindowState(patch: Partial<TauriWindowState>) {
          Object.assign(windowState, patch);
        },
        emitWindowResize() {
          for (const [eventId, listener] of eventListeners) {
            if (listener.event !== "tauri://resize") continue;
            const callback = callbacks.get(listener.callbackId);
            callback?.({
              event: listener.event,
              id: eventId,
              payload: { width: windowState.width, height: windowState.height },
            });
          }
        },
      };
      (window as unknown as Record<string, unknown>).__lexiconTauriMock =
        mockWindow;
      (window as unknown as Record<string, unknown>)
        .__TAURI_EVENT_PLUGIN_INTERNALS__ = {
        unregisterListener(event: string, eventId: number) {
          const listener = eventListeners.get(eventId);
          if (listener?.event === event) eventListeners.delete(eventId);
        },
      };
      (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {
        metadata: {
          currentWindow: { label: "main" },
          currentWebview: { windowLabel: "main", label: "main" },
        },
        convertFileSrc: (filePath: string) =>
          `asset://localhost/${encodeURIComponent(filePath)}`,
        transformCallback(callback: (payload: unknown) => void, once = false) {
          const id = nextCbId++;
          callbacks.set(id, (payload) => {
            if (once) callbacks.delete(id);
            callback(payload);
          });
          return id;
        },
        unregisterCallback(id: number) {
          callbacks.delete(id);
        },
        async invoke(cmd: string, args: unknown) {
          const record = (
            window as unknown as Record<
              string,
              (c: string, a: unknown) => Promise<void>
            >
          ).__lexiconRecordTauriInvoke;
          if (record) await record(cmd, args);
          if (
            Object.prototype.hasOwnProperty.call(customResponses, cmd)
          ) {
            return (customResponses as Record<string, unknown>)[cmd];
          }
          if (cmd === "plugin:event|listen") {
            const payload = args as { event?: string; handler?: number };
            const eventId = nextEventId++;
            eventListeners.set(eventId, {
              event: String(payload?.event ?? ""),
              callbackId: Number(payload?.handler ?? 0),
            });
            return eventId;
          }
          if (cmd === "plugin:event|unlisten") {
            const payload = args as { eventId?: number };
            if (payload?.eventId != null) {
              eventListeners.delete(payload.eventId);
            }
            return null;
          }
          if (cmd === "plugin:window|inner_size") {
            return { width: windowState.width, height: windowState.height };
          }
          if (cmd === "plugin:window|scale_factor") {
            return windowState.scaleFactor;
          }
          if (cmd === "plugin:window|is_maximized") {
            return windowState.maximized;
          }
          if (cmd === "plugin:window|is_fullscreen") {
            return windowState.fullscreen;
          }
          if (cmd === "get_auth_token") return "e2e-tauri-token";
          if (cmd === "ensure_backend") return true;
          if (cmd === "updates_managed_by_flatpak") return false;
          if (cmd === "native_pdf_preview_ready") {
            return {
              html: "<h1>Sample Print Title</h1><p>Printed body from Lexicon.</p>",
              styles: "body { font-family: serif; }",
              title: "Sample Print Title",
            };
          }
          return null;
        },
      };
    },
    {
      customResponses: overrides,
      initialWindow: options.window ?? {},
    },
  );

  return {
    invokes,
    async setWindowState(patch) {
      await page.evaluate((next) => {
        const mock = (
          window as unknown as {
            __lexiconTauriMock?: {
              setWindowState: (value: Partial<TauriWindowState>) => void;
            };
          }
        ).__lexiconTauriMock;
        mock?.setWindowState(next);
      }, patch);
    },
    async emitWindowResize(patch = {}) {
      await page.evaluate((next) => {
        const mock = (
          window as unknown as {
            __lexiconTauriMock?: {
              setWindowState: (value: Partial<TauriWindowState>) => void;
              emitWindowResize: () => void;
            };
          }
        ).__lexiconTauriMock;
        mock?.setWindowState(next);
        mock?.emitWindowResize();
      }, patch);
    },
  };
}

export const test = base.extend<
  { backendMocks: BackendController },
  { viteServer: ManagedServer }
>({
  viteServer: [
    async ({}, use) => {
      const server = await startViteServer();
      try {
        await use(server);
      } finally {
        await server.stop();
      }
    },
    { scope: "worker" },
  ],
  backendMocks: [
    async ({ page }, use) => {
      const controller = await installBackendMocks(page);
      await use(controller);
    },
    { auto: true },
  ],
});

export { expect } from "@playwright/test";
