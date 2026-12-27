// Lexicon backend client. Ports: 18000 (app), 8000 (dev).

export const BACKEND_PORTS = [18000, 8000];
export const PAIRED_TOKEN_STORAGE_KEY = "lexiconPairedToken";

const PING_PATH = "/extension/ping";
const PAIR_PATH = "/auth/pair";
const GRAMMAR_PATH = "/grammar/check";
const DICTIONARY_PATH = "/dictionary";
const DICTIONARY_ADD_PATH = "/dictionary/add";
const DICTIONARY_REMOVE_PATH = "/dictionary/remove";
const TRANSFORM_PATH = "/transform";
const AI_STATUS_PATH = "/ai/status";
const OPEN_AI_SETTINGS_PATH = "/extension/open-ai-settings";
const PROBE_TIMEOUT_MS = 2000;
const REQUEST_TIMEOUT_MS = 30000;

let baseUrl = null;
let authToken = null;
let pairedToken = null;

export function getBackendBaseUrl() {
  return baseUrl;
}

export function getAuthToken() {
  return authToken;
}

export function setAuthToken(token) {
  authToken = token;
  if (!token) pairedToken = null;
}

function pairingStorage() {
  const local =
    globalThis.browser?.storage?.local || globalThis.chrome?.storage?.local;
  if (
    local &&
    typeof local.get === "function" &&
    typeof local.set === "function"
  ) {
    return local;
  }
  return null;
}

async function loadStoredPairedToken() {
  const storage = pairingStorage();
  if (!storage) return pairedToken;
  try {
    const stored = await storage.get(PAIRED_TOKEN_STORAGE_KEY);
    const value = stored?.[PAIRED_TOKEN_STORAGE_KEY];
    if (typeof value === "string" && value.trim()) {
      pairedToken = value.trim();
      authToken = pairedToken;
    } else if (pairedToken && authToken === pairedToken) {
      pairedToken = null;
      authToken = null;
    }
  } catch {
    // A storage read error keeps the in-memory token for this session.
  }
  return pairedToken;
}

async function savePairedToken(token) {
  const value = typeof token === "string" ? token.trim() : "";
  if (!value) throw new Error("Pairing failed.");
  const storage = pairingStorage();
  if (storage) {
    await storage.set({ [PAIRED_TOKEN_STORAGE_KEY]: value });
  }
  pairedToken = value;
  authToken = value;
}

async function clearPairedToken() {
  const previous = pairedToken || authToken;
  pairedToken = null;
  if (previous && authToken === previous) authToken = null;
  const storage = pairingStorage();
  if (!storage) return;
  try {
    if (typeof storage.remove === "function") {
      await storage.remove(PAIRED_TOKEN_STORAGE_KEY);
    } else {
      await storage.set({ [PAIRED_TOKEN_STORAGE_KEY]: null });
    }
  } catch {
    // Storage may be unavailable during unload. Memory stays cleared.
  }
}

export async function hasPairedExtensionToken() {
  return Boolean(await loadStoredPairedToken());
}

export function isValidPing(body) {
  return (
    body !== null &&
    typeof body === "object" &&
    body.ok === true &&
    body.app === "lexicon"
  );
}

export function buildGrammarRequest(text, language = "en-US", ignore = []) {
  return { text, language, ignore };
}

export function buildDictionaryWordRequest(word) {
  return { word };
}

export function buildTransformRequest(prompt, text, options = {}) {
  const req = { prompt, text };
  if (options && typeof options.temperature === "number") {
    req.temperature = options.temperature;
  }
  if (options && Number.isInteger(options.maxTokens)) {
    req.max_tokens = options.maxTokens;
  }
  return req;
}

export function formatMatches(matches) {
  return (matches ?? []).map((m) => ({
    offset: m.offset,
    length: m.length,
    message: m.message,
    replacements: m.replacements ?? [],
    category: m.category ?? "",
  }));
}

async function fetchWithTimeout(
  url,
  options = {},
  timeoutMs = REQUEST_TIMEOUT_MS,
) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  const externalSignal = options.signal;
  const abort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener("abort", abort, { once: true });
    }
  }
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timeout);
    externalSignal?.removeEventListener("abort", abort);
  }
}

const HANDSHAKE_PATH = "/auth/handshake";

async function performHandshake(targetBaseUrl) {
  try {
    const response = await fetchWithTimeout(
      `${targetBaseUrl}${HANDSHAKE_PATH}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      },
      PROBE_TIMEOUT_MS,
    );
    if (!response.ok) return null;
    const body = await response.json();
    if (body && body.ok && typeof body.token === "string") {
      authToken = body.token;
      return authToken;
    }
  } catch {
    // Handshake failed or backend rejected origin.
  }
  return null;
}

function isFirefoxExtensionRuntime() {
  const url =
    globalThis.browser?.runtime?.getURL?.("") ||
    globalThis.chrome?.runtime?.getURL?.("") ||
    "";
  return url.startsWith("moz-extension://");
}

function createPairingRequiredError() {
  const error = new Error("pairing_required");
  error.status = 401;
  return error;
}

async function jsonRequest(path, options = {}) {
  if (isFirefoxExtensionRuntime() && !authToken) {
    const storedPairedToken = await loadStoredPairedToken();
    if (!storedPairedToken) {
      throw createPairingRequiredError();
    }
  }
  const headers = Object.assign({}, options.headers);
  if (authToken) {
    headers["Authorization"] = `Bearer ${authToken}`;
  }
  let response = await fetchWithTimeout(`${baseUrl}${path}`, { ...options, headers });
  if (response.status === 401 && baseUrl) {
    const storedPairedToken = await loadStoredPairedToken();
    if (storedPairedToken) {
      // A paired token that gets 401 was revoked. Drop the local pairing.
      await clearPairedToken();
    } else if (!isFirefoxExtensionRuntime()) {
      const freshToken = await performHandshake(baseUrl);
      if (freshToken) {
        const retryHeaders = Object.assign({}, options.headers, {
          Authorization: `Bearer ${freshToken}`,
        });
        response = await fetchWithTimeout(`${baseUrl}${path}`, { ...options, headers: retryHeaders });
      }
    }
  }
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    const error = new Error(
      data.detail || data.error || `Request failed: ${response.status}`,
    );
    error.status = response.status;
    throw error;
  }
  return response.json();
}

export async function discoverBackend() {
  for (const port of BACKEND_PORTS) {
    try {
      const response = await fetchWithTimeout(
        `http://127.0.0.1:${port}${PING_PATH}`,
        { cache: "no-store" },
        PROBE_TIMEOUT_MS,
      );
      if (!response.ok) continue;
      const body = await response.json();
      if (!isValidPing(body)) continue;
      baseUrl = `http://127.0.0.1:${port}`;
      const storedPairedToken = await loadStoredPairedToken();
      if (storedPairedToken) {
        authToken = storedPairedToken;
      } else if (!isFirefoxExtensionRuntime()) {
        await performHandshake(baseUrl);
      } else {
        authToken = null;
      }
      return baseUrl;
    } catch {
      // Port not available.
    }
  }
  baseUrl = null;
  authToken = null;
  return null;
}

export async function pairExtension(code) {
  const value = typeof code === "string" ? code.trim() : "";
  if (!value) throw new Error("Enter a pairing code.");
  if (!baseUrl) await discoverBackend();
  if (!baseUrl) throw new Error("backend_unreachable");
  let response;
  try {
    response = await fetchWithTimeout(`${baseUrl}${PAIR_PATH}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: value }),
    });
  } catch (error) {
    if (error?.name === "AbortError") throw error;
    throw new Error("backend_unreachable");
  }
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    if (data?.error === "invalid_pairing_code") {
      throw new Error("Invalid or expired pairing code.");
    }
    throw new Error(
      data?.detail || data?.error || `Pairing failed: ${response.status}`,
    );
  }
  const data = await response.json();
  if (!data?.ok || typeof data.token !== "string" || !data.token.trim()) {
    throw new Error("Pairing failed.");
  }
  await savePairedToken(data.token);
  return { ok: true, paired: true };
}

export async function checkGrammar(text, language = "en-US", ignore = []) {
  if (!baseUrl) throw new Error("backend_unreachable");
  const data = await jsonRequest(GRAMMAR_PATH, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(buildGrammarRequest(text, language, ignore)),
  });
  return formatMatches(data.matches);
}

export async function getDictionary() {
  if (!baseUrl) throw new Error("backend_unreachable");
  return jsonRequest(DICTIONARY_PATH, { cache: "no-store" });
}

export async function addDictionaryWord(word) {
  if (!baseUrl) throw new Error("backend_unreachable");
  return jsonRequest(DICTIONARY_ADD_PATH, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(buildDictionaryWordRequest(word)),
  });
}

export async function removeDictionaryWord(word) {
  if (!baseUrl) throw new Error("backend_unreachable");
  return jsonRequest(DICTIONARY_REMOVE_PATH, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(buildDictionaryWordRequest(word)),
  });
}

export async function transformText(prompt, text, options = {}) {
  if (!baseUrl) throw new Error("backend_unreachable");
  const data = await jsonRequest(TRANSFORM_PATH, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(buildTransformRequest(prompt, text, options)),
  });
  return data.text;
}

export async function getAiStatus() {
  if (!baseUrl) throw new Error("backend_unreachable");
  return jsonRequest(AI_STATUS_PATH, { cache: "no-store" });
}

// Fast subset of the AI status for hot paths. Older backends answer
// 404, which callers treat as a cue to use the full status instead.
export async function getAiStatusLite() {
  if (!baseUrl) throw new Error("backend_unreachable");
  return jsonRequest(`${AI_STATUS_PATH}/lite`, { cache: "no-store" });
}

export async function requestOpenAiSettings() {
  if (!baseUrl) throw new Error("backend_unreachable");
  return jsonRequest(OPEN_AI_SETTINGS_PATH, { method: "POST" });
}
