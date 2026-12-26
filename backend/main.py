import os
import re
import subprocess
import threading
import time
import uuid

if os.name == "nt":
    _CREATE_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
    _OrigPopen = subprocess.Popen

    class _NoWindowPopen(_OrigPopen):
        def __init__(self, *args, **kwargs):
            kwargs["creationflags"] = kwargs.get("creationflags", 0) | _CREATE_NO_WINDOW
            startupinfo = kwargs.get("startupinfo") or subprocess.STARTUPINFO()
            startupinfo.dwFlags |= getattr(subprocess, "STARTF_USESHOWWINDOW", 0)
            startupinfo.wShowWindow = getattr(subprocess, "SW_HIDE", 0)
            kwargs["startupinfo"] = startupinfo
            super().__init__(*args, **kwargs)

    subprocess.Popen = _NoWindowPopen

from contextlib import asynccontextmanager
from typing import Annotated

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from starlette.requests import ClientDisconnect
from starlette.types import ASGIApp, Message, Receive, Scope, Send

import auth
import gpu_manager
from ai_prefs import load_prefs, normalize_lmstudio_url, public_prefs, save_prefs
from dictionary import (
    add_word as add_dictionary_word,
)
from dictionary import (
    get_dictionary,
)
from dictionary import (
    remove_word as remove_dictionary_word,
)
from inference import (
    LM_STUDIO_SERVER,
    MAX_PROMPT_CHARS,
    MAX_TEXT_CHARS,
    BundledBackend,
    InferenceCancelled,
    InferenceUnavailable,
    LMStudioBackend,
    OllamaBackend,
    get_backend,
    get_hardware_diagnostics,
    get_loaded_bundled_model_info,
    gpu_summary_from_diagnostics,
    invalidate_hardware_cache,
    load_bundled_model,
    reload_bundled_engine,
    unload_active_backend,
)
from languagetool import check_text, close_tool
from model_manager import (
    active_model_download,
    cancel_download,
    cleanup_legacy_model,
    delete_model,
    download_model,
    get_upgrade_info,
    model_state,
    models_ready,
    verify_model_runs,
)


@asynccontextmanager
async def lifespan(app: FastAPI):
    # LanguageTool starts lazily on the first proofreading request so the
    # desktop window does not remain blank while the JVM warms up.
    # Inference backends also resolve lazily. Do not probe Ollama here: a
    # stopped local server can take several seconds to time out, and Tauri
    # waits for this sidecar before showing the first window.
    app.state.auth_token = auth.get_or_create_token()
    app.state.extension_auth_token = auth.generate_extension_token()
    app.state.paired_extension_token_hash = auth.load_paired_extension_token_hash()
    app.state.pairing_code_hash = ""
    app.state.pairing_code_expires_at = 0.0
    app.state.pairing_code_failures = 0
    app.state.ai_settings_request_id = 0
    app.state.ai_settings_requested_at = 0.0
    app.state.ai_settings_last_triggered_at = 0.0
    app.state.desktop_ui_last_poll_at = 0.0
    try:
        yield
    finally:
        close_tool()
        auth.cleanup_auth_token_file()


app = FastAPI(lifespan=lifespan)

# Pinned Chrome extension origins. The local API is not open to arbitrary
# extensions.
# Chrome: the ID derives from the `key` field in
# extension/chrome/manifest.json and is stable across machines. If the Web
# Store ID differs, add it here or via LEXICON_EXTENSION_ORIGINS.
# Firefox: moz-extension origins are random per profile. The regex below is a
# CORS filter only. It never grants a handshake token. A Firefox extension must
# pair with a desktop-generated one-time code and send its paired bearer token.
EXTENSION_ORIGINS = [
    "chrome-extension://egcfmlgpcidpanppnampkkdknogccpjg",
]
EXTENSION_ORIGIN_REGEX = (
    r"^moz-extension://[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"
)
PAIRING_CODE_TTL_SECONDS = auth.PAIRING_CODE_TTL_SECONDS
PAIRING_CODE_MAX_FAILURES = 5

# Desktop WebView origins. CORS allows these origins to send bearer requests.
# The handshake never returns a token to these origins.
TAURI_ORIGINS = [
    "tauri://localhost",
    "http://tauri.localhost",
    "https://tauri.localhost",
]

# Local development origins use loopback http URLs. The backend accepts
# them only when LEXICON_DEV_ORIGINS=1 is set. Packaged builds do not set it.
DEV_ORIGIN_REGEX = r"^http://(?:localhost|127\.0\.0\.1)(?::\d+)?$"


def _dev_origins_enabled() -> bool:
    """Return True when the local development origin flag is set.

    LEXICON_DEV_ORIGINS=1 is set by local development scripts and the
    development Tauri launcher. Packaged builds do not set it.
    """
    return os.environ.get("LEXICON_DEV_ORIGINS", "").strip() == "1"


def _extra_extension_origins() -> list[str]:
    """Return the extra extension origins from LEXICON_EXTENSION_ORIGINS."""
    override = os.environ.get("LEXICON_EXTENSION_ORIGINS", "")
    return [origin.strip() for origin in override.split(",") if origin.strip()]


def _cors_origins() -> list[str]:
    """Fixed CORS origins: Tauri WebView, pinned extensions, and overrides."""
    origins = [
        *TAURI_ORIGINS,
        *EXTENSION_ORIGINS,
        *_extra_extension_origins(),
    ]
    return list(dict.fromkeys(origins))


def _cors_origin_regex() -> str:
    """Build the CORS regex for Firefox origins and enabled dev origins.

    CORS admits well-formed moz-extension UUID origins because Firefox
    randomizes the UUID per profile. The allowed origin gets no token by
    itself. A request still needs a valid paired extension bearer token.
    """
    if _dev_origins_enabled():
        return f"(?:{EXTENSION_ORIGIN_REGEX})|(?:{DEV_ORIGIN_REGEX})"
    return EXTENSION_ORIGIN_REGEX


def _handshake_origin_scope(origin: str) -> str | None:
    """Return the token scope for an allowed handshake origin.

    Pinned Chrome extension origins get the extension scope. Local
    development origins get the desktop scope only when
    LEXICON_DEV_ORIGINS=1 is set. Firefox moz-extension origins must pair
    through /auth/pair. Tauri WebView origins never get a handshake token.
    """
    if origin in EXTENSION_ORIGINS:
        return "extension"
    if origin in _extra_extension_origins() and origin.startswith(
        "chrome-extension://"
    ):
        return "extension"
    if _dev_origins_enabled() and re.fullmatch(DEV_ORIGIN_REGEX, origin):
        return "desktop"
    return None


def _pairing_origin_allowed(origin: str) -> bool:
    """Return True when an origin can exchange a Firefox pairing code.

    Only well-formed moz-extension UUID origins can pair. Chrome uses the
    pinned handshake. Web, Tauri, and development origins can not pair.
    """
    return bool(re.fullmatch(EXTENSION_ORIGIN_REGEX, origin))


# Routes that an extension-scoped token may call. The method is part of the
# allow list so the token gets one action at each path.
EXTENSION_ALLOWED_ROUTES = frozenset(
    {
        ("POST", "/grammar/check"),
        ("GET", "/dictionary"),
        ("POST", "/dictionary/add"),
        ("POST", "/dictionary/remove"),
        ("POST", "/transform"),
        ("GET", "/ai/status"),
        ("GET", "/ai/status/lite"),
        ("POST", "/extension/open-ai-settings"),
    }
)


@app.middleware("http")
async def authenticate_request(request: Request, call_next):
    """Verify that requests to protected endpoints include a valid bearer token.

    The desktop token can call every protected endpoint. Extension tokens,
    both the Chrome handshake token and the persisted paired token, can call
    only the extension allow list and get 403 on other endpoints.
    Public probes (/health, /extension/ping), handshake (/auth/handshake),
    and pairing exchange (/auth/pair) stay accessible without a token.
    OPTIONS preflight passes through.

    Each authenticated request gets request.state.principal. The value is the
    token hash, so an endpoint can identify the caller without the raw token.
    """
    if request.method == "OPTIONS":
        return await call_next(request)

    path = request.url.path
    if path in ("/health", "/extension/ping", "/auth/handshake", "/auth/pair"):
        return await call_next(request)

    header = request.headers.get("authorization") or request.headers.get("Authorization") or ""
    candidate = header[7:].strip() if header.startswith("Bearer ") else ""
    desktop_token = getattr(app.state, "auth_token", None) or ""

    if auth.validate_token(candidate, desktop_token):
        request.state.principal = auth.hash_token(candidate)
        return await call_next(request)

    extension_token = getattr(app.state, "extension_auth_token", None) or ""
    paired_hash = getattr(app.state, "paired_extension_token_hash", None) or ""
    extension_scope = auth.validate_token(candidate, extension_token) or (
        auth.validate_token_hash(candidate, paired_hash)
    )
    if extension_scope:
        if (request.method, path) in EXTENSION_ALLOWED_ROUTES:
            request.state.principal = auth.hash_token(candidate)
            return await call_next(request)
        return JSONResponse(
            status_code=403,
            content={
                "error": "forbidden",
                "detail": "Token scope does not allow this endpoint",
            },
        )

    return JSONResponse(
        status_code=401,
        content={"error": "unauthorized", "detail": "Missing or invalid bearer token"},
    )


# Request body limits in bytes. JSON can need more bytes than the text has
# characters, so each limit stays above the largest body that a client sends.
DEFAULT_BODY_LIMIT = 64 * 1024
BODY_LIMITS = {
    "/auth/handshake": 1024,
    "/auth/pair": 1024,
    "/extension/open-ai-settings": 1024,
    "/grammar/check": 4 * 1024 * 1024,
    "/transform": 2 * 1024 * 1024,
    "/dictionary/add": 16 * 1024,
    "/dictionary/remove": 16 * 1024,
}
# These routes accept callers without a token. The middleware reads their body
# before the app runs, because /auth/handshake does not read its body.
UNAUTHENTICATED_BODY_ROUTES = frozenset({"/auth/handshake", "/auth/pair"})


def _declared_body_length(scope: Scope) -> int | None:
    """Return the Content-Length value, or None when the header is absent.

    Raise ValueError when a value is not a plain number or when values conflict.
    """
    values = {
        value.strip()
        for name, value in scope["headers"]
        if name.lower() == b"content-length"
    }
    if not values:
        return None
    # int() accepts a sign and underscores, so check for plain digits first.
    if len(values) > 1 or not all(value.isdigit() for value in values):
        raise ValueError("Content-Length is not valid.")
    return int(values.pop())


class RequestBodyLimitMiddleware:
    """Reject a request body that is larger than the limit for its route.

    This class uses the ASGI interface directly. A chunked request has no
    Content-Length, so the class also counts the bytes that receive() returns.
    """

    def __init__(self, app: ASGIApp):
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        path = scope["path"].rstrip("/")
        limit = BODY_LIMITS.get(path, DEFAULT_BODY_LIMIT)
        too_large = JSONResponse(
            status_code=413,
            content={
                "error": "request_too_large",
                "detail": "Request body is too large.",
            },
        )
        try:
            declared = _declared_body_length(scope)
        except ValueError:
            invalid_length = JSONResponse(
                status_code=400,
                content={
                    "error": "invalid_content_length",
                    "detail": "Content-Length header is invalid.",
                },
            )
            await invalid_length(scope, receive, send)
            return
        if declared is not None and declared > limit:
            await too_large(scope, receive, send)
            return

        if path in UNAUTHENTICATED_BODY_ROUTES:
            body = bytearray()
            more_body = True
            while more_body:
                message = await receive()
                if message["type"] == "http.disconnect":
                    return
                body += message.get("body", b"")
                if len(body) > limit:
                    await too_large(scope, receive, send)
                    return
                more_body = message.get("more_body", False)
            replayed = False

            async def replay_body() -> Message:
                nonlocal replayed
                if replayed:
                    return await receive()
                replayed = True
                return {"type": "http.request", "body": bytes(body), "more_body": False}

            await self.app(scope, replay_body, send)
            return

        received = 0
        overflowed = False
        response_started = False

        async def counted_receive() -> Message:
            nonlocal received, overflowed
            if overflowed:
                return {"type": "http.disconnect"}
            message = await receive()
            if message["type"] == "http.request":
                received += len(message.get("body", b""))
                if received > limit:
                    overflowed = True
                    return {"type": "http.disconnect"}
            return message

        async def guarded_send(message: Message) -> None:
            nonlocal response_started
            # FastAPI turns the disconnect into a 400 response. Drop it so that
            # the client gets the 413 response.
            if overflowed and not response_started:
                return
            if message["type"] == "http.response.start":
                response_started = True
            await send(message)

        try:
            await self.app(scope, counted_receive, guarded_send)
        except ClientDisconnect:
            if not overflowed:
                raise
        if overflowed and not response_started:
            await too_large(scope, receive, send)


# Register the body limit after authentication and before CORS. The limit then
# runs before the token check, and its responses carry CORS headers.
app.add_middleware(RequestBodyLimitMiddleware)

# Register CORS after authentication so FastAPI executes it outermost.
# This ensures 401 responses carry Access-Control-Allow-Origin for trusted origins.
app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_origins(),
    allow_origin_regex=_cors_origin_regex(),
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(RequestValidationError)
async def request_validation_failed(_request: Request, _exc: RequestValidationError):
    """Return a fixed body for an invalid request.

    The default FastAPI body includes the rejected input, so it can return
    document text or an API key.
    """
    return JSONResponse(
        status_code=422,
        content={
            "error": "invalid_request",
            "detail": "Request validation failed.",
        },
    )


# Names, tags, and identifiers.
ShortText = Annotated[str, Field(max_length=256)]


@app.post("/auth/handshake")
def auth_handshake(request: Request):
    """Return the active bearer token to pinned Chrome or dev origins.

    Pinned Chrome extension origins get the session extension token. Local
    development origins get the desktop token only when LEXICON_DEV_ORIGINS=1
    is set. Firefox moz-extension origins must pair through /auth/pair. The
    function rejects Tauri WebView and local origins in packaged builds. It
    returns 403 Forbidden for origins outside the handshake allow list. It
    returns 503 if the token is not ready.
    """
    origin = request.headers.get("origin") or request.headers.get("Origin") or ""
    scope = _handshake_origin_scope(origin)
    if scope is None:
        return JSONResponse(
            status_code=403,
            content={"error": "forbidden", "detail": "Disallowed handshake origin"},
        )

    state_attr = "extension_auth_token" if scope == "extension" else "auth_token"
    token = getattr(app.state, state_attr, None)
    if not token:
        return JSONResponse(
            status_code=503,
            content={"error": "auth_unavailable"},
        )
    return {"ok": True, "token": token}


_pairing_lock = threading.Lock()


def _pairing_now() -> float:
    """Return the monotonic clock used for pairing code expiry."""
    return time.monotonic()


def _clear_pairing_code_unlocked() -> None:
    """Clear the active pairing code. Caller holds _pairing_lock."""
    app.state.pairing_code_hash = ""
    app.state.pairing_code_expires_at = 0.0
    app.state.pairing_code_failures = 0


def _consume_pairing_code_unlocked(code: object) -> bool:
    """Validate and consume a pairing code. Caller holds _pairing_lock."""
    normalized = auth.normalize_pairing_code(code)
    if not normalized:
        return False
    expected_hash = getattr(app.state, "pairing_code_hash", "") or ""
    expires_at = float(getattr(app.state, "pairing_code_expires_at", 0.0) or 0.0)
    if not expected_hash or expires_at <= _pairing_now():
        _clear_pairing_code_unlocked()
        return False
    if not auth.validate_token_hash(normalized, expected_hash):
        failures = int(getattr(app.state, "pairing_code_failures", 0) or 0) + 1
        if failures >= PAIRING_CODE_MAX_FAILURES:
            _clear_pairing_code_unlocked()
        else:
            app.state.pairing_code_failures = failures
        return False
    _clear_pairing_code_unlocked()
    return True


class ExtensionPairRequest(BaseModel):
    # The limit allows the separators that normalize_pairing_code removes.
    code: str = Field(max_length=64)


@app.post("/extension/pairing-code")
def extension_pairing_code():
    """Create a one-time pairing code for a Firefox extension.

    Only the desktop token can call this endpoint. A new code replaces the
    previous code. The code expires after PAIRING_CODE_TTL_SECONDS.
    """
    code = auth.generate_pairing_code()
    normalized = auth.normalize_pairing_code(code)
    with _pairing_lock:
        app.state.pairing_code_hash = auth.hash_token(normalized)
        app.state.pairing_code_expires_at = _pairing_now() + PAIRING_CODE_TTL_SECONDS
        app.state.pairing_code_failures = 0
    return {"ok": True, "code": code, "expires_in": PAIRING_CODE_TTL_SECONDS}


@app.get("/extension/pairing")
def extension_pairing_status():
    """Return whether an extension token is paired. Desktop token only."""
    paired = bool(getattr(app.state, "paired_extension_token_hash", None))
    return {"ok": True, "paired": paired}


@app.delete("/extension/pairing")
def extension_pairing_revoke():
    """Revoke the paired extension token and clear the pairing file.

    Only the desktop token can call this endpoint. The lock keeps the file
    and the in-memory hash consistent during a concurrent pairing exchange.
    The token returns 401 at the next request.
    """
    with _pairing_lock:
        try:
            auth.clear_paired_extension_token()
        except OSError:
            return JSONResponse(
                status_code=503,
                content={"error": "pairing_unavailable"},
            )
        _clear_pairing_code_unlocked()
        app.state.paired_extension_token_hash = ""
    return {"ok": True, "paired": False}


@app.post("/auth/pair")
def auth_pair(request: Request, body: ExtensionPairRequest):
    """Exchange a one-time pairing code for a persisted extension token.

    The caller must use a Firefox moz-extension origin. The function returns
    403 for a bad origin or a bad, expired, or used code. It returns 503 if
    the pairing file cannot be saved.
    """
    origin = request.headers.get("origin") or request.headers.get("Origin") or ""
    if not _pairing_origin_allowed(origin):
        return JSONResponse(
            status_code=403,
            content={"error": "forbidden", "detail": "Disallowed pairing origin"},
        )
    with _pairing_lock:
        if not _consume_pairing_code_unlocked(body.code):
            return JSONResponse(
                status_code=403,
                content={"error": "invalid_pairing_code"},
            )
        token = auth.generate_extension_token()
        try:
            auth.save_paired_extension_token(token)
        except OSError:
            return JSONResponse(
                status_code=503,
                content={"error": "pairing_unavailable"},
            )
        app.state.paired_extension_token_hash = auth.hash_token(token)
    return {"ok": True, "token": token, "scope": "extension"}


class GrammarRequest(BaseModel):
    # A full desktop proofread sends the complete document in one request.
    text: str = Field(max_length=500_000)
    language: ShortText = "en-US"
    # The words have no length limit. Clients send the complete dictionary, so
    # one long saved word would make every check fail.
    ignore: list[str] = Field(default=[], max_length=20_000)


class DictionaryWordRequest(BaseModel):
    word: str = Field(max_length=1024)


class ModelDownloadRequest(BaseModel):
    model_key: ShortText = "2b"


class TransformRequest(BaseModel):
    prompt: str = Field(max_length=MAX_PROMPT_CHARS)
    text: str = Field(max_length=MAX_TEXT_CHARS)
    model_key: ShortText | None = None
    backend: ShortText | None = None  # Backend name, or None for automatic selection.
    request_id: ShortText | None = None
    temperature: float | None = None
    max_tokens: int | None = None


class TransformCancelRequest(BaseModel):
    request_id: ShortText


class _TransformJob:
    """Manage the cancellation signal and active model response for one run."""

    def __init__(self):
        self.cancel_event = threading.Event()
        self._response = None
        self._lock = threading.Lock()

    def set_response(self, response):
        close_now = False
        with self._lock:
            if response is None:
                self._response = None
            elif self.cancel_event.is_set():
                close_now = True
            else:
                self._response = response
        if close_now:
            response.close()

    def cancel(self):
        self.cancel_event.set()
        with self._lock:
            response = self._response
            self._response = None
        if response is not None:
            response.close()


# The client chooses the request ID, so the ID alone does not identify a job.
# The key includes the principal so that a caller can reach only its own jobs.
_transform_jobs: dict[tuple[str, str], _TransformJob] = {}
_transform_jobs_lock = threading.Lock()


def _start_transform_job(
    principal: str, request_id: str | None
) -> tuple[tuple[str, str], _TransformJob]:
    job_key = (principal, request_id or uuid.uuid4().hex)
    job = _TransformJob()
    with _transform_jobs_lock:
        previous = _transform_jobs.get(job_key)
        _transform_jobs[job_key] = job
    if previous is not None:
        previous.cancel()
    return job_key, job


def _remove_transform_job(job_key: tuple[str, str], job: _TransformJob) -> None:
    with _transform_jobs_lock:
        if _transform_jobs.get(job_key) is job:
            _transform_jobs.pop(job_key, None)


@app.get("/health")
def health():
    return {"status": "ok"}


@app.get("/extension/ping")
def extension_ping():
    """Health probe for the browser extension.

    It has no LanguageTool or model dependencies. It proves the caller is
    talking to Lexicon's backend and not another process on the port.
    """
    return {"ok": True, "app": "lexicon"}


AI_SETTINGS_COOLDOWN_SECONDS = 2.0
AI_SETTINGS_REQUEST_TTL_SECONDS = 15.0
DESKTOP_UI_HEARTBEAT_TTL_SECONDS = 5.0
_desktop_ui_lock = threading.Lock()


def _desktop_ui_now() -> float:
    """Return the monotonic clock for desktop UI action timing."""
    return time.monotonic()


@app.post("/extension/open-ai-settings")
def extension_open_ai_settings():
    """Queue a request to open Settings -> Lex's Engine in the desktop app.

    Accepts no parameters and runs no system commands.
    Returns desktop_available=False when no desktop poll occurred recently.
    """
    with _desktop_ui_lock:
        now = _desktop_ui_now()
        last_poll = float(getattr(app.state, "desktop_ui_last_poll_at", 0.0) or 0.0)
        if last_poll <= 0.0 or now - last_poll > DESKTOP_UI_HEARTBEAT_TTL_SECONDS:
            return {"ok": True, "queued": False, "desktop_available": False}
        last_triggered = float(
            getattr(app.state, "ai_settings_last_triggered_at", 0.0) or 0.0
        )
        if last_triggered > 0.0 and now - last_triggered < AI_SETTINGS_COOLDOWN_SECONDS:
            return JSONResponse(
                status_code=429,
                content={"ok": False, "error": "rate_limited"},
            )
        app.state.ai_settings_request_id = (
            int(getattr(app.state, "ai_settings_request_id", 0) or 0) + 1
        )
        app.state.ai_settings_requested_at = now
        app.state.ai_settings_last_triggered_at = now
        return {"ok": True, "queued": True, "desktop_available": True}


@app.post("/desktop/ui-action/claim")
def desktop_ui_action_claim():
    """Return and clear a pending desktop UI action. Desktop token only."""
    with _desktop_ui_lock:
        now = _desktop_ui_now()
        app.state.desktop_ui_last_poll_at = now
        request_id = int(getattr(app.state, "ai_settings_request_id", 0) or 0)
        if request_id <= 0:
            return {"ok": True, "action": None}
        requested_at = float(getattr(app.state, "ai_settings_requested_at", 0.0) or 0.0)
        app.state.ai_settings_request_id = 0
        app.state.ai_settings_requested_at = 0.0
        if requested_at <= 0.0 or now - requested_at > AI_SETTINGS_REQUEST_TTL_SECONDS:
            return {"ok": True, "action": None}
        return {"ok": True, "action": "open_ai_settings"}


@app.get("/dictionary")
def dictionary_get():
    """Return the canonical user dictionary and its change revision."""
    return {"ok": True, **get_dictionary()}


@app.post("/dictionary/add")
def dictionary_add(request: DictionaryWordRequest):
    """Add one dictionary word without replacing concurrent changes."""
    try:
        return {"ok": True, **add_dictionary_word(request.word)}
    except ValueError:
        return JSONResponse(
            status_code=400, content={"error": "Dictionary word cannot be empty."}
        )
    except OSError:
        return JSONResponse(
            status_code=503,
            content={"error": "dictionary_unavailable"},
        )


@app.post("/dictionary/remove")
def dictionary_remove(request: DictionaryWordRequest):
    """Remove one dictionary word without replacing concurrent changes."""
    try:
        return {"ok": True, **remove_dictionary_word(request.word)}
    except ValueError:
        return JSONResponse(
            status_code=400, content={"error": "Dictionary word cannot be empty."}
        )
    except OSError:
        return JSONResponse(
            status_code=503,
            content={"error": "dictionary_unavailable"},
        )


@app.post("/shutdown")
def shutdown():
    """Gracefully stop the sidecar and its LanguageTool JVM."""
    close_tool()
    server = getattr(app.state, "server", None)
    if server is not None:
        server.should_exit = True
    return {"shutting_down": server is not None}


@app.post("/ai/restart")
def ai_restart():
    """Gracefully cycle the sidecar for clean accelerator runtime switching."""
    close_tool()
    server = getattr(app.state, "server", None)
    if server is not None:
        server.should_exit = True
    return {"restarting": True}


class ModelLoadRequest(BaseModel):
    model_key: ShortText | None = None


@app.post("/ai/load")
@app.post("/model/load")
def ai_load(request: ModelLoadRequest | None = None):
    """Load LLM model weights into RAM or GPU memory."""
    try:
        info = load_bundled_model(request.model_key if request else None)
        return {"loaded": True, **info}
    except Exception:
        return JSONResponse(status_code=500, content={"error": "model_load_failed"})


@app.post("/ai/unload")
@app.post("/model/unload")
def ai_unload():
    """Tier 1 offload: free LLM model weights from RAM."""
    unload_active_backend()
    return {"unloaded": "llm", "loaded": False, "model_key": None}


@app.post("/languagetool/unload")
def languagetool_unload():
    """Tier 2 offload: stop LanguageTool JVM."""
    close_tool()
    return {"unloaded": "languagetool"}




@app.post("/grammar/check")
def grammar_check(request: GrammarRequest):
    try:
        dictionary = get_dictionary()
        ignore = [*request.ignore, *dictionary["words"]]
        matches = check_text(request.text, request.language, ignore)
        return {"matches": matches}
    except Exception as exc:
        # Keep the Java-missing hint. Do not return exception text or paths.
        detail = "grammar_engine_unavailable"
        if "java" in str(exc).lower():
            detail = "can't find Java"
        return JSONResponse(
            status_code=503,
            content={
                "error": "grammar_engine_unavailable",
                "detail": detail,
            },
        )


@app.get("/model/status")
def model_status(key: str = "2b"):
    """Download/ready state for a specific model key (per-key, so switching
    models doesn't make the progress bar flicker between sizes)."""
    return model_state(key)


@app.get("/ai/status")
def ai_status():
    """Single probe the frontend calls on load: which backend is active, is
    Ollama reachable, which bundled models are ready, and the user's saved
    preference. Drives the first-run setup flow and the settings
    surface."""
    prefs = load_prefs()
    # Probe both local servers at the same time.
    from concurrent.futures import ThreadPoolExecutor

    ollama = OllamaBackend()
    lmstudio = LMStudioBackend(
        base_url=prefs.get("lmstudio_url") or LM_STUDIO_SERVER,
        model=prefs.get("lmstudio_model") or None,
        api_key=prefs.get("lmstudio_api_key") or None,
    )
    with ThreadPoolExecutor(max_workers=2) as executor:
        ollama_probe = executor.submit(ollama._chat_models)
        lmstudio_probe = executor.submit(lmstudio._models)
        ollama_models = ollama_probe.result()
        lmstudio_models = lmstudio_probe.result()
        lmstudio_loaded_models = lmstudio.loaded_models()
    ollama_available = bool(ollama_models)
    lmstudio_available = bool(lmstudio_models)
    active = get_backend(
        probe_results={
            "ollama": ollama_models,
            "lmstudio": lmstudio_models,
            "lmstudio_loaded": lmstudio_loaded_models,
        }
    )
    pref_model_key = prefs.get("model_key") or "2b"
    loaded_info = get_loaded_bundled_model_info()
    tier_upgrades = {
        key: get_upgrade_info(key)
        for key in ("2b", "0.8b", "quality")
    }
    upgrade_info = tier_upgrades.get(pref_model_key, {})
    if not upgrade_info.get("upgrade_available"):
        for key in ("2b", "0.8b", "quality"):
            alt_info = tier_upgrades.get(key, {})
            if alt_info.get("upgrade_available"):
                upgrade_info = alt_info
                break

    diag = get_hardware_diagnostics()

    return {
        "ollama_available": ollama_available,
        "ollama_models": ollama_models,
        "lmstudio_available": lmstudio_available,
        "lmstudio_models": lmstudio_models,
        "lmstudio_loaded_models": lmstudio_loaded_models,
        "lmstudio_server_available": lmstudio.server_reachable(),
        "lmstudio_auth_required": lmstudio.authentication_required(),
        "models_ready": models_ready(),
        "model_key": prefs["model_key"],
        "loaded_model_key": loaded_info.get("model_key"),
        "is_model_loaded": loaded_info.get("loaded", False),
        "loaded_device": loaded_info.get("device"),
        "preference": public_prefs(prefs),
        "active_backend": active.name,
        "active_model_key": getattr(active, "model_key", None),
        "upgrade_available": upgrade_info.get("upgrade_available", False),
        "accuracy_gain": upgrade_info.get("accuracy_gain"),
        "size_diff": upgrade_info.get("size_diff"),
        "upgrade_model_key": upgrade_info.get("model_key"),
        "upgrade_tier_name": upgrade_info.get("tier_name"),
        "upgrade_info": upgrade_info,
        "tier_upgrades": tier_upgrades,
        "active_download": active_model_download(),
        "active_gpu_download": gpu_manager.active_package_download(),
        "gpu_info": gpu_summary_from_diagnostics(diag),
        "hardware": diag,
    }


@app.get("/ai/hardware")
def ai_hardware_get():
    """Detailed hardware diagnostics for CPU, Memory, GPU, and recommendations."""
    return get_hardware_diagnostics()


class GpuPackageActionRequest(BaseModel):
    package: ShortText  # e.g. "cuda" or "vulkan"


@app.get("/ai/gpu/packages")
def ai_gpu_packages_get():
    """Available and installed modular acceleration packages for system hardware."""
    diag = get_hardware_diagnostics()
    accelerators = diag.get("accelerators", {})
    gpu = diag.get("gpu", {})
    nv_info = {
        "name": gpu.get("name"),
        "cuda_available": gpu.get("backend") == "CUDA" and gpu.get("count", 0) > 0,
    }
    packages = gpu_manager.get_available_packages(accelerators, nv_info)
    return {
        "packages": packages,
        "engine_supported": gpu.get("engine_supported", False),
        "offload_supported": gpu.get("offload_supported", False),
        "active_backend": gpu.get("backend", "None"),
    }


_ALLOWED_ACTIVATE_BACKENDS = {
    "cuda": "cuda",
    "vulkan": "vulkan",
    "cpu": "cpu",
}


def _resolve_gpu_package_id(package: str) -> str | None:
    spec = gpu_manager.PACKAGE_REGISTRY.get(package)
    if not spec:
        return None
    return str(spec["id"])


@app.post("/ai/gpu/packages/install")
def ai_gpu_packages_install(request: GpuPackageActionRequest):
    """Start asynchronous streaming download and installation of an accelerator pack."""
    package_id = _resolve_gpu_package_id(request.package)
    if not package_id:
        return JSONResponse(status_code=400, content={"error": "unknown_package"})
    try:
        status = gpu_manager.start_package_download_async(package_id)
    except ValueError:
        return JSONResponse(status_code=400, content={"error": "unsupported_platform"})
    return status


@app.post("/ai/gpu/packages/cancel")
def ai_gpu_packages_cancel(request: GpuPackageActionRequest):
    """Cancel in-flight download of an accelerator pack."""
    package_id = _resolve_gpu_package_id(request.package)
    if not package_id:
        return JSONResponse(status_code=400, content={"error": "unknown_package"})
    return gpu_manager.cancel_package_download(package_id)


@app.post("/ai/gpu/packages/uninstall")
def ai_gpu_packages_uninstall(request: GpuPackageActionRequest):
    """Remove installed accelerator pack and reload default engine."""
    package_id = _resolve_gpu_package_id(request.package)
    if not package_id:
        return JSONResponse(status_code=400, content={"error": "unknown_package"})
    success = gpu_manager.uninstall_package(package_id)
    reload_bundled_engine()
    invalidate_hardware_cache()
    return {"success": success, "package": package_id}


@app.post("/ai/gpu/packages/activate")
def ai_gpu_packages_activate(request: GpuPackageActionRequest):
    """Switch active runtime preference and reload bundled engine."""
    package_id = _ALLOWED_ACTIVATE_BACKENDS.get((request.package or "").lower())
    if not package_id:
        return JSONResponse(status_code=400, content={"error": "unknown_package"})
    gpu_manager.set_preferred_backend(package_id)
    gpu_manager.configure_engine_library_path()
    current = load_prefs()
    save_prefs(
        current.get("backend", "auto"),
        current.get("model_key", "2b"),
        current.get("ollama_model", ""),
        current.get("lmstudio_model", ""),
        current.get("lmstudio_url", ""),
        current.get("lmstudio_api_key"),
        device="gpu",
        limit_vram_offload=current.get("limit_vram_offload", True),
        proofreading_language=current.get("proofreading_language", "en-US"),
    )
    reload_bundled_engine()
    invalidate_hardware_cache()
    return {"success": True, "active_package": package_id}


class HardwareSettingsRequest(BaseModel):
    device: ShortText  # "gpu" or "cpu"
    limit_vram_offload: bool | None = None


@app.post("/ai/hardware/settings")
def ai_hardware_settings_set(request: HardwareSettingsRequest):
    """Persist GPU/CPU compute device and memory offload settings."""
    current = load_prefs()
    next_offload = (
        current.get("limit_vram_offload", True)
        if request.limit_vram_offload is None
        else bool(request.limit_vram_offload)
    )
    settings_changed = request.device != current.get("device") or next_offload != bool(
        current.get("limit_vram_offload", True)
    )
    save_prefs(
        current["backend"],
        current["model_key"],
        current.get("ollama_model", ""),
        current.get("lmstudio_model", ""),
        current.get("lmstudio_url", ""),
        current.get("lmstudio_api_key"),
        device=request.device,
        limit_vram_offload=request.limit_vram_offload,
    )
    if settings_changed:
        unload_active_backend()
    get_backend(force_refresh=True)
    return get_hardware_diagnostics()


@app.get("/ai/preference")
def ai_preference_get():
    """Current persisted backend choice."""
    return public_prefs()


class AiPreferenceRequest(BaseModel):
    backend: ShortText  # Backend name: auto, ollama, lmstudio, or bundled.
    model_key: ShortText = "2b"  # Bundled model tier: 2b, 0.8b, or quality.
    ollama_model: ShortText = ""  # Selected Ollama model name.
    lmstudio_model: ShortText = ""  # Selected LM Studio model name.
    # LM Studio server URL; omit to keep the saved URL.
    lmstudio_url: str | None = Field(default=None, max_length=2048)
    # Optional LM Studio API token.
    lmstudio_api_key: str | None = Field(default=None, max_length=4096)
    device: ShortText | None = None  # "gpu" or "cpu"
    limit_vram_offload: bool | None = None
    proofreading_language: ShortText | None = None  # BCP 47 tag shared with the extension.


@app.post("/ai/preference")
def ai_preference_set(request: AiPreferenceRequest):
    """Persist the user's backend choice so it survives restarts and drives
    get_backend(). The editor's AI tools read this via get_backend()."""
    if request.lmstudio_url is not None:
        try:
            normalize_lmstudio_url(request.lmstudio_url)
        except ValueError:
            return JSONResponse(
                status_code=400,
                content={"error": "invalid_lmstudio_url"},
            )
    current = load_prefs()
    backend_changed = request.backend is not None and request.backend != current.get("backend")
    model_changed = request.model_key is not None and request.model_key != current.get("model_key")
    device_changed = request.device is not None and request.device != current.get("device")
    offload_changed = (
        request.limit_vram_offload is not None
        and request.limit_vram_offload != current.get("limit_vram_offload")
    )
    prefs = save_prefs(
        request.backend,
        request.model_key,
        request.ollama_model,
        request.lmstudio_model,
        request.lmstudio_url,
        request.lmstudio_api_key,
        device=request.device,
        limit_vram_offload=request.limit_vram_offload,
        proofreading_language=request.proofreading_language,
    )
    if backend_changed or model_changed or device_changed or offload_changed:
        unload_active_backend()
    # Force the cached backend to re-resolve against the new preference.
    get_backend(force_refresh=True)
    return public_prefs(prefs)


@app.get("/ai/status/lite")
def ai_status_lite():
    """Fast subset of /ai/status for hot paths (extension popup and badge).

    Skips GPU detection, hardware diagnostics, upgrade metadata, model
    lists, and any external probe the saved preference does not need, so
    a bundled setup answers from local state alone.
    """
    from concurrent.futures import ThreadPoolExecutor

    prefs = load_prefs()
    backend_choice = prefs.get("backend", "auto")
    ollama_models: list = []
    lmstudio_models: list = []

    def probe_ollama():
        try:
            return OllamaBackend()._chat_models()
        except Exception:
            return []

    def probe_lmstudio():
        try:
            return LMStudioBackend(
                base_url=prefs.get("lmstudio_url") or LM_STUDIO_SERVER,
                model=prefs.get("lmstudio_model") or None,
                api_key=prefs.get("lmstudio_api_key") or None,
            )._models()
        except Exception:
            return []

    jobs = {}
    with ThreadPoolExecutor(max_workers=2) as executor:
        if backend_choice in ("auto", "ollama"):
            jobs["ollama"] = executor.submit(probe_ollama)
        if backend_choice in ("auto", "lmstudio"):
            jobs["lmstudio"] = executor.submit(probe_lmstudio)
        if "ollama" in jobs:
            ollama_models = jobs["ollama"].result()
        if "lmstudio" in jobs:
            lmstudio_models = jobs["lmstudio"].result()

    active = get_backend(
        probe_results={"ollama": ollama_models, "lmstudio": lmstudio_models}
    )
    loaded_info = get_loaded_bundled_model_info()
    return {
        "preference": public_prefs(prefs),
        "models_ready": models_ready(),
        "model_key": prefs.get("model_key") or "2b",
        "loaded_model_key": loaded_info.get("model_key"),
        "is_model_loaded": loaded_info.get("loaded", False),
        "loaded_device": loaded_info.get("device"),
        "ollama_available": bool(ollama_models),
        "lmstudio_available": bool(lmstudio_models),
        "active_backend": active.name,
        "active_model_key": getattr(active, "model_key", None),
    }


class ProofreadingLanguageRequest(BaseModel):
    language: ShortText = "en-US"  # BCP 47 tag shared by the desktop app and the extension.


@app.post("/proofreading/language")
def proofreading_language_set(request: ProofreadingLanguageRequest):
    """Persist the proofreading language so the desktop app and the browser
    extension check the same variant. Changing it never unloads the model."""
    current = load_prefs()
    prefs = save_prefs(
        current.get("backend", "auto"),
        current.get("model_key", "2b"),
        current.get("ollama_model", ""),
        current.get("lmstudio_model", ""),
        current.get("lmstudio_url", ""),
        current.get("lmstudio_api_key", ""),
        device=current.get("device"),
        limit_vram_offload=current.get("limit_vram_offload"),
        proofreading_language=request.language,
    )
    return {"proofreading_language": prefs["proofreading_language"]}


@app.post("/model/cancel")
def model_cancel(request: ModelDownloadRequest | None = None):
    """Signal an in-flight download to abort at the next chunk."""
    model_key = request.model_key if request else None
    cancel_download(model_key)
    return {"cancelled": True, "model_key": model_key}


@app.post("/transform/cancel")
def transform_cancel(request: TransformCancelRequest, http_request: Request):
    """Cancel the caller's active transform and close its model response."""
    with _transform_jobs_lock:
        job = _transform_jobs.get((http_request.state.principal, request.request_id))
    if job is None:
        return {"cancelled": False, "request_id": request.request_id}
    job.cancel()
    return {"cancelled": True, "request_id": request.request_id}


@app.post("/model/delete")
def model_delete(request: ModelDownloadRequest):
    """Remove a downloaded GGUF (user switched models / freed space)."""
    try:
        delete_model(request.model_key)
    except ValueError:
        return JSONResponse(status_code=400, content={"error": "unknown_model"})
    except OSError:
        return JSONResponse(status_code=500, content={"error": "model_delete_failed"})
    return {"deleted": request.model_key}


@app.post("/model/cleanup-legacy")
def model_cleanup_legacy(request: ModelDownloadRequest):
    """Remove an obsolete previous-generation model file to reclaim disk space,
    strictly guarded by verifying that the primary model runs correctly.
    """
    if not verify_model_runs(request.model_key):
        return JSONResponse(
            status_code=400,
            content={
                "error": (
                    "Cannot cleanup legacy model: primary model failed execution verification."
                )
            },
        )
    try:
        result = cleanup_legacy_model(request.model_key, primary_verified=True)
    except ValueError:
        return JSONResponse(status_code=400, content={"error": "unknown_model"})
    if result.get("error"):
        return JSONResponse(
            status_code=500,
            content={"cleaned": False, "error": "legacy_cleanup_failed"},
        )
    return {
        "cleaned": bool(result.get("cleaned")),
        "reclaimed_bytes": int(result.get("reclaimed_bytes") or 0),
        "reclaimed_gb": str(result.get("reclaimed_gb") or "0 GB"),
    }


@app.post("/model/verify")
def model_verify(request: ModelDownloadRequest):
    """Verify whether the downloaded primary model executes correctly."""
    ok = verify_model_runs(request.model_key)
    return {"verified": ok, "model_key": request.model_key}


@app.post("/model/download")
def model_download(request: ModelDownloadRequest):
    """Download and activate the requested bundled model tier.

    The frontend labels this action "Download & enable", so persist the
    bundled preference only after the file is ready. This keeps onboarding and
    Settings consistent, including when the user chooses the Light tier.
    """
    try:
        status = download_model(request.model_key)
    except ValueError:
        return JSONResponse(status_code=400, content={"error": "unknown_model"})
    except RuntimeError as exc:
        if "cancelled" in str(exc).lower():
            return {"state": "cancelled", "error": None}
        return JSONResponse(status_code=500, content={"error": "model_download_failed"})
    if status.get("state") == "ready":
        current = load_prefs()
        save_prefs(
            "bundled",
            request.model_key,
            current.get("ollama_model", ""),
            current.get("lmstudio_model", ""),
            current.get("lmstudio_url", ""),
        )
        get_backend(force_refresh=True)
    response_body = {
        "state": str(status.get("state") or "idle"),
        "bytes_done": int(status.get("bytes_done") or 0),
        "bytes_total": int(status.get("bytes_total") or 0),
        "error": "model_download_failed" if status.get("error") else None,
    }
    if status.get("legacy_reclaimed"):
        response_body["legacy_reclaimed"] = True
    if status.get("reclaimed_message"):
        response_body["reclaimed_message"] = str(status["reclaimed_message"])
    if status.get("cleanup_error"):
        response_body["cleanup_error"] = "Could not remove the previous model file."
    return response_body


@app.post("/transform")
def transform(request: TransformRequest, http_request: Request):
    """Run a text transform with the active backend.

    The request can select a backend or a bundled model tier.
    """
    job_key, job = _start_transform_job(
        http_request.state.principal, request.request_id
    )
    try:
        if request.backend == "bundled":
            backend = BundledBackend(model_key=request.model_key or "2b")
        elif request.backend == "ollama":
            backend = OllamaBackend()
        elif request.backend == "lmstudio":
            prefs = load_prefs()
            backend = LMStudioBackend(
                base_url=prefs.get("lmstudio_url") or LM_STUDIO_SERVER,
                model=prefs.get("lmstudio_model") or None,
                api_key=prefs.get("lmstudio_api_key") or None,
            )
        else:
            backend = get_backend()
        opts = {
            "cancel_event": job.cancel_event,
            "on_response": job.set_response,
        }
        if request.temperature is not None:
            opts["temperature"] = request.temperature
        if request.max_tokens is not None:
            opts["max_tokens"] = request.max_tokens
        result = backend.complete(
            request.prompt,
            request.text,
            **opts,
        )
    except InferenceCancelled:
        return JSONResponse(
            status_code=499,
            content={"error": "cancelled"},
        )
    except InferenceUnavailable:
        return JSONResponse(
            status_code=503,
            content={"error": "inference_unavailable"},
        )
    except Exception:
        return JSONResponse(
            status_code=500,
            content={"error": "transform_failed"},
        )
    finally:
        _remove_transform_job(job_key, job)
    return {"text": result}
