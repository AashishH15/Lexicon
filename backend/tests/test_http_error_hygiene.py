"""HTTP handlers must not send exception text to the client."""

import asyncio
import json
import sys
from pathlib import Path
from unittest.mock import patch

import pytest
from fastapi.middleware.cors import CORSMiddleware
from fastapi.testclient import TestClient
from starlette.requests import Request

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import ai_prefs  # noqa: E402
import main  # noqa: E402
from inference import InferenceUnavailable  # noqa: E402
from main import app  # noqa: E402

SECRET_PATH = r"C:\Users\secret\AppData\Lexicon\models\secret.gguf"
SECRET_MARKER = "secret.gguf"


@pytest.fixture
def client():
    with TestClient(app) as test_client:
        test_client.headers["Authorization"] = f"Bearer {app.state.auth_token}"
        yield test_client


def test_grammar_check_keeps_java_hint_without_exception_text(monkeypatch):
    def boom(*_args, **_kwargs):
        raise Exception(f"can't find Java at {SECRET_PATH}")

    monkeypatch.setattr(main, "check_text", boom)
    response = main.grammar_check(main.GrammarRequest(text="teh cat"))
    body = json.loads(response.body.decode())

    assert response.status_code == 503
    assert body["error"] == "grammar_engine_unavailable"
    assert "java" in body["detail"].lower()
    assert SECRET_PATH not in body["detail"]
    assert SECRET_PATH not in json.dumps(body)


def test_grammar_check_uses_generic_detail_for_other_failures(monkeypatch):
    def boom(*_args, **_kwargs):
        raise Exception(f"JVM exploded at {SECRET_PATH}")

    monkeypatch.setattr(main, "check_text", boom)
    response = main.grammar_check(main.GrammarRequest(text="teh cat"))
    body = json.loads(response.body.decode())

    assert response.status_code == 503
    assert body["error"] == "grammar_engine_unavailable"
    assert body["detail"] == "grammar_engine_unavailable"
    assert SECRET_PATH not in json.dumps(body)


def test_model_delete_does_not_echo_oserror_text(client):
    with patch("main.delete_model", side_effect=OSError(f"locked {SECRET_PATH}")):
        response = client.post("/model/delete", json={"model_key": "2b"})

    body = response.json()
    assert response.status_code == 500
    assert body["error"] == "model_delete_failed"
    assert SECRET_PATH not in json.dumps(body)


def test_model_download_does_not_echo_runtime_error_text(client):
    with patch(
        "main.download_model",
        side_effect=RuntimeError(f"disk full at {SECRET_PATH}"),
    ):
        response = client.post("/model/download", json={"model_key": "2b"})

    body = response.json()
    assert response.status_code == 500
    assert body["error"] == "model_download_failed"
    assert SECRET_PATH not in json.dumps(body)


def test_transform_does_not_echo_inference_error_text(client):
    class BoomBackend:
        name = "bundled"

        def complete(self, *_args, **_kwargs):
            raise InferenceUnavailable(f"missing weights at {SECRET_PATH}")

    with patch("main.get_backend", return_value=BoomBackend()):
        response = client.post(
            "/transform",
            json={"prompt": "Rewrite.", "text": "Hello."},
        )

    body = response.json()
    assert response.status_code == 503
    assert body["error"] == "inference_unavailable"
    assert SECRET_PATH not in json.dumps(body)


def test_model_cleanup_legacy_does_not_echo_oserror_text(tmp_path, client):
    import model_manager

    legacy_file = tmp_path / model_manager.MODELS["legacy-2b"]["filename"]
    legacy_file.write_bytes(b"legacy")
    primary_file = tmp_path / model_manager.MODELS["2b"]["filename"]
    with open(primary_file, "wb") as handle:
        handle.write(b"GGUF")
        handle.truncate(int(model_manager.MODELS["2b"]["size"] * 0.95))

    with (
        patch("model_manager.models_dir", return_value=str(tmp_path)),
        patch("main.verify_model_runs", return_value=True),
        patch("model_manager.os.remove", side_effect=PermissionError(f"locked {SECRET_PATH}")),
    ):
        response = client.post("/model/cleanup-legacy", json={"model_key": "2b"})

    assert response.status_code == 500
    serialized = json.dumps(response.json())
    assert SECRET_MARKER not in serialized
    assert SECRET_PATH not in response.text


def test_model_download_does_not_echo_returned_status_errors(client):
    status = {
        "state": "error",
        "bytes_done": 0,
        "bytes_total": 100,
        "error": f"failed writing {SECRET_PATH}",
        "cleanup_error": f"locked {SECRET_PATH}",
    }
    with patch("main.download_model", return_value=status):
        response = client.post("/model/download", json={"model_key": "2b"})

    serialized = json.dumps(response.json())
    assert SECRET_MARKER not in serialized
    assert SECRET_PATH not in response.text


def test_model_status_does_not_leak_exception_text_after_failed_download(
    tmp_path, client
):
    import model_manager

    model_manager.MODEL_STATUS.clear()
    try:
        with (
            patch("model_manager.models_dir", return_value=str(tmp_path)),
            patch("model_manager._free_space", return_value=10**12),
            patch(
                "model_manager._stream_download",
                side_effect=OSError(f"cannot access {SECRET_PATH}"),
            ),
        ):
            client.post("/model/download", json={"model_key": "2b"})
            status_resp = client.get("/model/status?key=2b")

        serialized = json.dumps(status_resp.json())
        assert SECRET_MARKER not in serialized
        assert SECRET_PATH not in status_resp.text
    finally:
        model_manager.MODEL_STATUS.clear()


CHROME_ORIGIN = main.EXTENSION_ORIGINS[0]
FIREFOX_ORIGIN = "moz-extension://12345678-1234-1234-1234-123456789abc"
TOO_LARGE_BODY = {
    "error": "request_too_large",
    "detail": "Request body is too large.",
}
INVALID_LENGTH_BODY = {
    "error": "invalid_content_length",
    "detail": "Content-Length header is invalid.",
}
AUTH_BODY_LIMIT = 1024
GRAMMAR_BODY_LIMIT = 4 * 1024 * 1024
TRANSFORM_BODY_LIMIT = 2 * 1024 * 1024
DICTIONARY_BODY_LIMIT = 16 * 1024
DEFAULT_BODY_LIMIT = 64 * 1024

BODY_LIMIT_ROUTES = [
    ("/auth/pair", FIREFOX_ORIGIN, AUTH_BODY_LIMIT),
    ("/auth/pair/", FIREFOX_ORIGIN, AUTH_BODY_LIMIT),
    ("/auth/handshake", CHROME_ORIGIN, AUTH_BODY_LIMIT),
    ("/auth/handshake/", CHROME_ORIGIN, AUTH_BODY_LIMIT),
    ("/grammar/check", CHROME_ORIGIN, GRAMMAR_BODY_LIMIT),
    ("/transform", CHROME_ORIGIN, TRANSFORM_BODY_LIMIT),
    ("/dictionary/add", CHROME_ORIGIN, DICTIONARY_BODY_LIMIT),
    ("/dictionary/remove", CHROME_ORIGIN, DICTIONARY_BODY_LIMIT),
    ("/ai/preference", CHROME_ORIGIN, DEFAULT_BODY_LIMIT),
]


class StreamedResponse:
    """Hold the response and the number of request chunks that the app read."""

    def __init__(self, messages, chunks_read):
        start = messages[0]
        self.status_code = start["status"]
        self.headers = {
            name.decode().lower(): value.decode() for name, value in start["headers"]
        }
        self.body = b"".join(message.get("body", b"") for message in messages[1:])
        self.starts = sum(
            message["type"] == "http.response.start" for message in messages
        )
        self.chunks_read = chunks_read


def send_raw(
    path, chunks, origin=CHROME_ORIGIN, token=None, extra_headers=(), target=app
):
    """Send request chunks through the ASGI interface.

    TestClient joins a streamed body into one message. This helper keeps the
    chunks apart, so a test can prove that the limit stops the read early.
    """
    headers = [(b"origin", origin.encode()), (b"content-type", b"application/json")]
    if token is not None:
        headers.append((b"authorization", f"Bearer {token}".encode()))
    headers.extend(extra_headers)
    scope = {
        "type": "http",
        "asgi": {"version": "3.0"},
        "http_version": "1.1",
        "method": "POST",
        "scheme": "http",
        "path": path,
        "raw_path": path.encode(),
        "query_string": b"",
        "root_path": "",
        "headers": headers,
        "client": ("127.0.0.1", 50000),
        "server": ("127.0.0.1", 8000),
    }
    messages = []
    chunks_read = 0

    async def run():
        done = asyncio.Event()

        async def receive():
            nonlocal chunks_read
            if chunks_read < len(chunks):
                chunk = chunks[chunks_read]
                chunks_read += 1
                return {
                    "type": "http.request",
                    "body": chunk,
                    "more_body": chunks_read < len(chunks),
                }
            await done.wait()
            return {"type": "http.disconnect"}

        async def send(message):
            messages.append(message)
            if message["type"] == "http.response.body" and not message.get("more_body"):
                done.set()

        await asyncio.wait_for(target(scope, receive, send), timeout=20)

    asyncio.run(run())
    return StreamedResponse(messages, chunks_read)


@pytest.fixture
def handler_calls(monkeypatch, tmp_path):
    """Record each call that gets past the request checks to a stateful handler.

    The preference file moves to a temporary directory. A request that passes
    the checks by mistake must not change the real user settings.
    """
    calls = []
    monkeypatch.setattr(ai_prefs, "PREFS_PATH", str(tmp_path / "ai_prefs.json"))

    def record(name, result):
        def recorder(*_args, **_kwargs):
            calls.append(name)
            return result

        return recorder

    snapshot = {"revision": 1, "words": []}
    monkeypatch.setattr(
        main, "_consume_pairing_code_unlocked", record("pair", False)
    )
    monkeypatch.setattr(main, "_handshake_origin_scope", record("handshake", None))
    monkeypatch.setattr(main, "get_dictionary", lambda: snapshot)
    monkeypatch.setattr(main, "check_text", record("grammar", []))
    monkeypatch.setattr(main, "get_backend", record("transform", None))
    monkeypatch.setattr(main, "add_dictionary_word", record("add", snapshot))
    monkeypatch.setattr(main, "remove_dictionary_word", record("remove", snapshot))
    monkeypatch.setattr(main, "save_prefs", record("preference", {}))
    monkeypatch.setattr(main, "load_bundled_model", record("load", {}))
    monkeypatch.setattr(main, "download_model", record("download", {}))
    return calls


def _oversized_chunks(limit):
    """Return a marked body that crosses the limit well before its last chunk."""
    size = max(limit // 4, 1)
    marker = SECRET_PATH.encode()
    return [marker.ljust(size, b"x")] + [b"x" * size] * 11


def _assert_rejected(response, origin, status_code, expected_body):
    assert response.status_code == status_code
    assert json.loads(response.body) == expected_body
    assert response.starts == 1
    assert SECRET_MARKER.encode() not in response.body
    assert response.headers["access-control-allow-origin"] == origin


@pytest.mark.parametrize(("path", "origin", "limit"), BODY_LIMIT_ROUTES)
def test_content_length_over_limit_is_rejected_unread(
    client, handler_calls, path, origin, limit
):
    response = send_raw(
        path,
        [SECRET_PATH.encode()],
        origin=origin,
        token=app.state.auth_token,
        extra_headers=[(b"content-length", str(limit + 1).encode())],
    )

    _assert_rejected(response, origin, 413, TOO_LARGE_BODY)
    assert response.chunks_read == 0
    assert handler_calls == []


@pytest.mark.parametrize(("path", "origin", "limit"), BODY_LIMIT_ROUTES)
def test_streamed_body_over_limit_is_rejected_early(
    client, handler_calls, path, origin, limit
):
    chunks = _oversized_chunks(limit)
    response = send_raw(
        path,
        chunks,
        origin=origin,
        token=app.state.auth_token,
        extra_headers=[(b"transfer-encoding", b"chunked")],
    )

    _assert_rejected(response, origin, 413, TOO_LARGE_BODY)
    assert response.chunks_read < len(chunks)
    assert handler_calls == []


def test_streamed_body_is_counted_when_content_length_is_too_small(
    client, handler_calls
):
    response = send_raw(
        "/auth/pair",
        _oversized_chunks(AUTH_BODY_LIMIT),
        origin=FIREFOX_ORIGIN,
        extra_headers=[(b"content-length", b"10")],
    )

    _assert_rejected(response, FIREFOX_ORIGIN, 413, TOO_LARGE_BODY)
    assert handler_calls == []


@pytest.mark.parametrize(
    "values",
    [
        [b"-1"],
        [b"+5"],
        [b"1_0"],
        [b"abc"],
        [b""],
        [b"9" * 5000],
        [b"5", b"6"],
        [b"5, 6"],
    ],
)
def test_invalid_content_length_is_rejected(client, handler_calls, values):
    response = send_raw(
        "/grammar/check",
        [b'{"text":"hi"}'],
        token=app.state.auth_token,
        extra_headers=[(b"content-length", value) for value in values],
    )

    _assert_rejected(response, CHROME_ORIGIN, 400, INVALID_LENGTH_BODY)
    assert response.chunks_read == 0
    assert handler_calls == []


def test_repeated_equal_content_length_is_accepted(client, handler_calls):
    body = b'{"text":"hi"}'
    length = str(len(body)).encode()
    response = send_raw(
        "/grammar/check",
        [body],
        token=app.state.auth_token,
        extra_headers=[(b"content-length", length), (b"content-length", length)],
    )

    assert response.status_code == 200
    assert handler_calls == ["grammar"]


@pytest.mark.parametrize("with_length", [True, False])
def test_body_exactly_at_limit_reaches_the_handler(client, handler_calls, with_length):
    for path, origin, limit, payload, expected in (
        ("/auth/pair", FIREFOX_ORIGIN, AUTH_BODY_LIMIT, b'{"code":"AB"}', 403),
        ("/grammar/check", CHROME_ORIGIN, GRAMMAR_BODY_LIMIT, b'{"text":"hi"}', 200),
    ):
        # JSON permits trailing spaces, so they pad the body to an exact size.
        body = payload.ljust(limit, b" ")
        headers = [(b"content-length", str(limit).encode())] if with_length else []
        response = send_raw(
            path,
            [body[: limit // 2], body[limit // 2 :]],
            origin=origin,
            token=app.state.auth_token,
            extra_headers=headers,
        )
        assert response.status_code == expected

    assert handler_calls == ["pair", "grammar"]


def test_empty_handshake_body_still_returns_a_token(client):
    response = send_raw("/auth/handshake", [b""])

    assert response.status_code == 200
    assert json.loads(response.body)["token"] == app.state.extension_auth_token


def test_streamed_oversized_body_without_a_token_stays_unauthorized(
    client, handler_calls
):
    response = send_raw("/grammar/check", _oversized_chunks(GRAMMAR_BODY_LIMIT))

    assert response.status_code == 401
    assert handler_calls == []


def _limited_app(inner):
    """Wrap an ASGI app in the same order as the sidecar: CORS, then the limit."""
    return CORSMiddleware(
        main.RequestBodyLimitMiddleware(inner), allow_origins=[CHROME_ORIGIN]
    )


def test_overflow_sends_413_when_the_app_raises_on_disconnect():
    async def inner(scope, receive, send):
        await Request(scope, receive).body()
        raise AssertionError("The app must not get the complete body.")

    response = send_raw(
        "/transform", _oversized_chunks(TRANSFORM_BODY_LIMIT), target=_limited_app(inner)
    )

    _assert_rejected(response, CHROME_ORIGIN, 413, TOO_LARGE_BODY)


def test_overflow_does_not_replace_a_started_response():
    async def inner(_scope, receive, send):
        await send({"type": "http.response.start", "status": 200, "headers": []})
        while (await receive())["type"] != "http.disconnect":
            pass
        await send({"type": "http.response.body", "body": b"partial"})

    response = send_raw(
        "/transform", _oversized_chunks(TRANSFORM_BODY_LIMIT), target=_limited_app(inner)
    )

    assert response.starts == 1
    assert response.status_code == 200
    assert response.body == b"partial"


INVALID_REQUEST_BODY = {
    "error": "invalid_request",
    "detail": "Request validation failed.",
}
SHORT_LIMIT = 256
PREFERENCE = {"backend": "auto"}

# Each entry has the route, its model, the field, the limit, and other fields.
STRING_LIMITS = [
    ("/auth/pair", main.ExtensionPairRequest, "code", 64, {}),
    ("/grammar/check", main.GrammarRequest, "text", 500_000, {}),
    ("/grammar/check", main.GrammarRequest, "language", SHORT_LIMIT, {"text": "a"}),
    ("/dictionary/add", main.DictionaryWordRequest, "word", 1024, {}),
    ("/dictionary/remove", main.DictionaryWordRequest, "word", 1024, {}),
    ("/transform", main.TransformRequest, "prompt", 20_000, {"text": "a"}),
    ("/transform", main.TransformRequest, "text", 100_000, {"prompt": "a"}),
    *(
        ("/transform", main.TransformRequest, field, SHORT_LIMIT, {"prompt": "a", "text": "a"})
        for field in ("model_key", "backend", "request_id")
    ),
    ("/transform/cancel", main.TransformCancelRequest, "request_id", SHORT_LIMIT, {}),
    ("/model/download", main.ModelDownloadRequest, "model_key", SHORT_LIMIT, {}),
    ("/model/load", main.ModelLoadRequest, "model_key", SHORT_LIMIT, {}),
    ("/ai/gpu/packages/install", main.GpuPackageActionRequest, "package", SHORT_LIMIT, {}),
    ("/ai/hardware/settings", main.HardwareSettingsRequest, "device", SHORT_LIMIT, {}),
    ("/proofreading/language", main.ProofreadingLanguageRequest, "language", SHORT_LIMIT, {}),
    ("/ai/preference", main.AiPreferenceRequest, "backend", SHORT_LIMIT, {}),
    *(
        ("/ai/preference", main.AiPreferenceRequest, field, SHORT_LIMIT, PREFERENCE)
        for field in (
            "model_key",
            "ollama_model",
            "lmstudio_model",
            "device",
            "proofreading_language",
        )
    ),
    ("/ai/preference", main.AiPreferenceRequest, "lmstudio_url", 2048, PREFERENCE),
    ("/ai/preference", main.AiPreferenceRequest, "lmstudio_api_key", 4096, PREFERENCE),
]
STRING_LIMIT_IDS = [f"{path}-{field}" for path, _model, field, _limit, _rest in STRING_LIMITS]


def _assert_fixed_validation_error(response):
    assert response.status_code == 422
    assert response.json() == INVALID_REQUEST_BODY
    assert SECRET_MARKER not in response.text


@pytest.mark.parametrize(
    ("path", "model", "field", "limit", "rest"), STRING_LIMITS, ids=STRING_LIMIT_IDS
)
def test_string_field_limit_rejects_without_echo(
    client, handler_calls, path, model, field, limit, rest
):
    at_limit = SECRET_MARKER.ljust(limit, "x")
    assert getattr(model.model_validate({**rest, field: at_limit}), field) == at_limit

    response = client.post(path, json={**rest, field: at_limit + "x"})

    _assert_fixed_validation_error(response)
    assert handler_calls == []


def test_every_request_model_string_field_has_a_limit():
    """A new unbounded string field must not enter the API without a limit."""
    unbounded = []
    for name, model in vars(main).items():
        if not isinstance(model, type) or model is main.BaseModel:
            continue
        if not issubclass(model, main.BaseModel):
            continue
        for field, schema in model.model_json_schema().get("properties", {}).items():
            for option in schema.get("anyOf", [schema]):
                if option.get("type") == "string" and "maxLength" not in option:
                    unbounded.append(f"{name}.{field}")
                if option.get("type") == "array" and "maxItems" not in option:
                    unbounded.append(f"{name}.{field}")

    assert unbounded == []


def test_grammar_ignore_list_limit_rejects_without_echo(client, handler_calls):
    words = [SECRET_MARKER] * 20_000
    assert len(main.GrammarRequest(text="a", ignore=words).ignore) == 20_000

    response = client.post(
        "/grammar/check", json={"text": "a", "ignore": [*words, SECRET_MARKER]}
    )

    _assert_fixed_validation_error(response)
    assert handler_calls == []


def test_grammar_ignore_accepts_one_long_word(client, handler_calls):
    response = client.post("/grammar/check", json={"text": "a", "ignore": ["x" * 5000]})

    assert response.status_code == 200
    assert handler_calls == ["grammar"]


@pytest.mark.parametrize(
    "content",
    [
        json.dumps({"text": {"nested": SECRET_PATH}}),
        json.dumps({"text": "a", "ignore": [{"nested": SECRET_PATH}]}),
        json.dumps({SECRET_MARKER: SECRET_PATH}),
        json.dumps(SECRET_PATH),
        '{"text": "' + SECRET_MARKER,
    ],
)
def test_malformed_request_does_not_echo_input(client, handler_calls, content):
    response = client.post(
        "/grammar/check", content=content, headers={"Content-Type": "application/json"}
    )

    _assert_fixed_validation_error(response)
    assert handler_calls == []


def test_validation_error_keeps_cors_headers(client):
    response = client.post("/grammar/check", json={}, headers={"Origin": CHROME_ORIGIN})

    _assert_fixed_validation_error(response)
    assert response.headers["access-control-allow-origin"] == CHROME_ORIGIN
