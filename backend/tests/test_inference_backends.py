"""Test local inference backends."""

import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest
import requests

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import ai_prefs  # noqa: E402
import inference  # noqa: E402
from inference import (  # noqa: E402
    InferenceCancelled,
    InferenceUnavailable,
    LMStudioBackend,
)


class FakeResponse:
    def __init__(self, payload=None, lines=None, status_code=200):
        self.payload = payload
        self.lines = lines or []
        self.status_code = status_code
        self.closed = False

    def raise_for_status(self):
        if self.status_code >= 400:
            raise requests.HTTPError(response=self)
        return None

    def json(self):
        return self.payload

    def iter_lines(self, decode_unicode=True):
        return iter(self.lines)

    def close(self):
        self.closed = True


def test_lmstudio_uses_native_models_endpoint(monkeypatch):
    requests_seen = []

    def fake_get(url, timeout, allow_redirects):
        requests_seen.append((url, timeout))
        return FakeResponse(
            {
                "models": [
                    {
                        "type": "llm",
                        "key": "qwen/qwen3-4b",
                        "loaded_instances": [{"id": "qwen/qwen3-4b"}],
                    },
                    {
                        "type": "embedding",
                        "key": "nomic-embed-text",
                        "loaded_instances": [{"id": "nomic-embed-text"}],
                    },
                    {
                        "type": "llm",
                        "key": "llama/llama-3.2-3b",
                        "loaded_instances": [],
                    },
                ]
            }
        )

    monkeypatch.setattr("inference.requests.get", fake_get)

    backend = LMStudioBackend("http://localhost:1234/v1")

    assert backend.available()
    assert backend._models() == ["qwen/qwen3-4b", "llama/llama-3.2-3b"]
    assert backend.loaded_models() == ["qwen/qwen3-4b"]
    assert requests_seen == [
        ("http://localhost:1234/api/v1/models", 3.0),
        ("http://localhost:1234/api/v1/models", 3.0),
    ]


def test_lmstudio_falls_back_to_openai_models_endpoint(monkeypatch):
    requests_seen = []

    def fake_get(url, timeout, allow_redirects):
        requests_seen.append(url)
        if url.endswith("/api/v1/models"):
            return FakeResponse(status_code=404)
        return FakeResponse({"data": [{"id": "qwen/qwen3-4b"}]})

    monkeypatch.setattr("inference.requests.get", fake_get)

    backend = LMStudioBackend()

    assert backend.available()
    assert requests_seen == [
        "http://localhost:1234/api/v1/models",
        "http://localhost:1234/v1/models",
    ]


def test_lmstudio_allows_jit_model_without_loaded_instance(monkeypatch):
    monkeypatch.setattr(
        "inference.requests.get",
        lambda url, timeout, allow_redirects: FakeResponse(
            {
                "models": [
                    {
                        "type": "llm",
                        "key": "qwen/qwen3.5-9b",
                        "loaded_instances": [],
                    }
                ]
            }
        ),
    )

    backend = LMStudioBackend()

    assert backend._models() == ["qwen/qwen3.5-9b"]
    assert backend.loaded_models() == []
    assert backend.available()


def test_lmstudio_reports_authentication_required(monkeypatch):
    monkeypatch.setattr(
        "inference.requests.get",
        lambda url, timeout, allow_redirects: FakeResponse(status_code=401),
    )

    backend = LMStudioBackend()

    assert backend._models() == []
    assert backend.server_reachable()
    assert backend.authentication_required()


def test_lmstudio_sends_openai_chat_completion(monkeypatch):
    requests_seen = []

    def fake_get(url, timeout, allow_redirects):
        if url.endswith("/api/v1/models"):
            return FakeResponse(status_code=404)
        return FakeResponse({"data": [{"id": "qwen/qwen3-4b"}]})

    def fake_post(url, json, stream, timeout, allow_redirects):
        requests_seen.append((url, json, timeout))
        return FakeResponse(
            lines=[
                'data: {"choices":[{"delta":{"reasoning":"skip"}}]}',
                'data: {"choices":[{"delta":{"content":"Rewritten "}}]}',
                'data: {"choices":[{"delta":{"content":"text"}}]}',
                "data: [DONE]",
            ],
        )

    monkeypatch.setattr("inference.requests.get", fake_get)
    monkeypatch.setattr("inference.requests.post", fake_post)

    result = LMStudioBackend().complete("Make it concise.", "A long sentence.")

    assert result == "Rewritten text"
    assert requests_seen[0][0] == "http://localhost:1234/v1/chat/completions"
    assert requests_seen[0][1]["model"] == "qwen/qwen3-4b"
    assert requests_seen[0][1]["stream"] is True
    assert requests_seen[0][1]["enable_thinking"] is False
    assert "reasoning_effort" not in requests_seen[0][1]
    assert requests_seen[0][1]["messages"][1]["content"] == (
        "Make it concise.\n\nA long sentence."
    )


def test_lmstudio_sends_api_token_to_probe_and_completion(monkeypatch):
    requests_seen = []

    def fake_get(url, timeout, headers, allow_redirects):
        requests_seen.append(("get", url, headers))
        return FakeResponse(
            {
                "models": [
                    {
                        "type": "llm",
                        "loaded_instances": [{"id": "qwen/qwen3-4b"}],
                    }
                ]
            }
        )

    def fake_post(url, json, stream, timeout, headers, allow_redirects):
        requests_seen.append(("post", url, headers))
        return FakeResponse(lines=['data: {"choices":[{"delta":{"content":"Done"}}]}'])

    monkeypatch.setattr("inference.requests.get", fake_get)
    monkeypatch.setattr("inference.requests.post", fake_post)

    result = LMStudioBackend(api_key="  test-token  ").complete("Rewrite.", "Text.")

    assert result == "Done"
    assert requests_seen[0][2] == {"Authorization": "Bearer test-token"}
    assert requests_seen[1][2] == {"Authorization": "Bearer test-token"}


def test_lmstudio_uses_manual_preferred_model_name(monkeypatch):
    requests_seen = []

    def fake_post(url, json, stream, timeout, allow_redirects):
        requests_seen.append(json)
        return FakeResponse(lines=['data: {"choices":[{"delta":{"content":"Done"}}]}'])

    monkeypatch.setattr("inference.requests.post", fake_post)

    result = LMStudioBackend(model="publisher/model@q4_k_m").complete(
        "Rewrite.", "Text."
    )

    assert result == "Done"
    assert requests_seen[0]["model"] == "publisher/model@q4_k_m"


def test_lmstudio_rejects_reasoning_only_output(monkeypatch):
    monkeypatch.setattr(
        "inference.requests.get",
        lambda url, timeout, allow_redirects: FakeResponse({"data": [{"id": "qwen/qwen3-4b"}]}),
    )
    monkeypatch.setattr(
        "inference.requests.post",
        lambda url, json, stream, timeout, allow_redirects: FakeResponse(
            lines=[
                'data: {"choices":[{"delta":{"reasoning":"still thinking"}}]}',
                "data: [DONE]",
            ]
        ),
    )

    with pytest.raises(InferenceUnavailable, match="no final text"):
        LMStudioBackend().complete("Rewrite.", "Text.")


def test_ollama_disables_thinking_and_returns_streamed_text(monkeypatch):
    requests_seen = []

    def fake_post(url, json, stream, timeout, allow_redirects):
        requests_seen.append((url, json, stream, timeout))
        return FakeResponse(
            lines=[
                '{"response":"Rewritten "}',
                '{"response":"text","done":true}',
            ]
        )

    monkeypatch.setattr("inference.requests.post", fake_post)

    result = inference.OllamaBackend(model="qwen3.5").complete(
        "Make it concise.", "A long sentence."
    )

    assert result == "Rewritten text"
    assert requests_seen[0][1]["stream"] is True
    assert requests_seen[0][1]["think"] is False


SECRET_INPUT = "secret-draft-marker"


@pytest.fixture
def backend_side_effects(monkeypatch):
    """Record each step that complete() must not reach with an overlong input."""
    calls = []

    def record(name):
        def recorder(*_args, **_kwargs):
            calls.append(name)
            raise AssertionError(f"complete() reached {name}")

        return recorder

    class RecordingLock:
        def __enter__(self):
            record("lock")()

        def __exit__(self, *_args):
            return False

    monkeypatch.setattr("inference.requests.get", record("probe"))
    monkeypatch.setattr("inference.requests.post", record("post"))
    monkeypatch.setattr("inference.touch_ai_activity", record("activity"))
    monkeypatch.setattr("inference._BUNDLED_GENERATION_LOCK", RecordingLock())
    monkeypatch.setattr(inference.BundledBackend, "_ensure_loaded", record("load"))
    return calls


@pytest.mark.parametrize("field", ["prompt", "text"])
@pytest.mark.parametrize(
    "backend_class",
    [inference.OllamaBackend, LMStudioBackend, inference.BundledBackend],
)
def test_complete_rejects_overlong_input_before_any_work(
    backend_side_effects, backend_class, field
):
    limits = {"prompt": 20_000, "text": 100_000}
    values = {"prompt": "Rewrite.", "text": "Text."}
    values[field] = SECRET_INPUT.ljust(limits[field] + 1, "x")

    with pytest.raises(InferenceUnavailable) as caught:
        backend_class().complete(values["prompt"], values["text"])

    assert str(caught.value) == "The transform input is too long."
    assert backend_side_effects == []


@pytest.mark.parametrize(
    "backend_class",
    [inference.OllamaBackend, LMStudioBackend, inference.BundledBackend],
)
def test_complete_forwards_input_at_the_limit(monkeypatch, backend_class):
    forwarded = []

    def fake_post(url, json, stream, timeout, allow_redirects):
        forwarded.append(json.get("prompt") or json["messages"][1]["content"])
        return FakeResponse(lines=[VALID_STREAM_LINE])

    class Session:
        def create_chat_completion(self, **kwargs):
            forwarded.append(kwargs["messages"][1]["content"])
            return {"choices": [{"message": {"content": "ok"}}]}

    monkeypatch.setattr("inference.requests.post", fake_post)
    if backend_class is inference.BundledBackend:
        backend = backend_class()
        backend._llm = Session()
    else:
        backend = backend_class(model="qwen3.5")
    prompt = "p" * 20_000
    text = "t" * 100_000

    backend.complete(prompt, text)

    assert forwarded == [f"{prompt}\n\n{text}"]


def test_ollama_stream_stops_after_cancellation(monkeypatch):
    started = threading.Event()
    cancel_event = threading.Event()
    response = FakeResponse()

    def iter_lines(decode_unicode=True):
        started.set()
        while not response.closed:
            time.sleep(0.001)
            if not response.closed:
                yield '{"response":"partial"}'

    response.iter_lines = iter_lines
    monkeypatch.setattr(
        "inference.requests.post",
        lambda url, json, stream, timeout, allow_redirects: response,
    )
    errors = []

    def run():
        try:
            inference.OllamaBackend(model="qwen3.5").complete(
                "Rewrite.", "Text.", cancel_event=cancel_event
            )
        except Exception as exc:  # noqa: BLE001 - The test checks the exception type.
            errors.append(exc)

    thread = threading.Thread(target=run)
    thread.start()
    assert started.wait(1)
    cancel_event.set()
    response.close()
    thread.join(1)

    assert not thread.is_alive()
    assert isinstance(errors[0], InferenceCancelled)


def test_lmstudio_requires_an_available_model(monkeypatch):
    monkeypatch.setattr(
        "inference.requests.get",
        lambda url, timeout, allow_redirects: FakeResponse({"data": []}),
    )

    with pytest.raises(InferenceUnavailable, match="no available LLM"):
        LMStudioBackend().complete("Rewrite.", "Text.")


def test_lmstudio_reports_a_reachable_server_without_a_loaded_model(monkeypatch):
    monkeypatch.setattr(
        "inference.requests.get",
        lambda url, timeout, allow_redirects: FakeResponse({"data": []}),
    )

    backend = LMStudioBackend()

    assert not backend.available()
    assert backend.server_reachable()


REDIRECT_STATUSES = (301, 302, 307, 308)
REDIRECT_LOCATION = "http://redirect-target.invalid/private-path"
# One line that both the Ollama and the LM Studio stream parsers accept.
VALID_STREAM_LINE = (
    '{"response":"leaked","done":true,"choices":[{"delta":{"content":"leaked"}}]}'
)
COMPLETION_BACKENDS = [
    pytest.param(inference.OllamaBackend, id="ollama"),
    pytest.param(LMStudioBackend, id="lmstudio"),
]


def _redirect_response(status_code, payload=None, lines=None):
    """Return a redirect whose body passes for a normal reply.

    The valid body makes a test fail when the client ignores the 3xx status.
    """
    response = FakeResponse(payload, lines=lines, status_code=status_code)
    response.headers = {"Location": REDIRECT_LOCATION}
    return response


@pytest.mark.parametrize("status_code", REDIRECT_STATUSES)
def test_ollama_model_probe_refuses_redirects(monkeypatch, status_code):
    requests_seen = []

    def fake_get(url, **kwargs):
        requests_seen.append((url, kwargs.get("allow_redirects")))
        return _redirect_response(status_code, {"models": [{"name": "qwen3.5"}]})

    monkeypatch.setattr("inference.requests.get", fake_get)

    backend = inference.OllamaBackend("http://localhost:11434")

    assert backend._tags() == []
    assert requests_seen == [("http://localhost:11434/api/tags", False)]
    assert not backend.available()


@pytest.mark.parametrize("status_code", REDIRECT_STATUSES)
def test_lmstudio_native_model_probe_refuses_redirects(monkeypatch, status_code):
    requests_seen = []

    def fake_get(url, **kwargs):
        requests_seen.append((url, kwargs.get("allow_redirects")))
        return _redirect_response(
            status_code,
            {"models": [{"type": "llm", "key": "qwen/qwen3-4b"}]},
        )

    monkeypatch.setattr("inference.requests.get", fake_get)

    backend = LMStudioBackend("http://localhost:1234")

    assert backend._models() == []
    # A redirect must not start the /v1/models fallback.
    assert requests_seen == [("http://localhost:1234/api/v1/models", False)]
    assert not backend.server_reachable()
    assert not backend.authentication_required()


@pytest.mark.parametrize("status_code", REDIRECT_STATUSES)
def test_lmstudio_openai_model_probe_refuses_redirects(monkeypatch, status_code):
    requests_seen = []

    def fake_get(url, **kwargs):
        requests_seen.append((url, kwargs.get("allow_redirects")))
        if url.endswith("/api/v1/models"):
            return FakeResponse(status_code=404)
        return _redirect_response(status_code, {"data": [{"id": "qwen/qwen3-4b"}]})

    monkeypatch.setattr("inference.requests.get", fake_get)

    backend = LMStudioBackend("http://localhost:1234")

    assert backend._models() == []
    assert requests_seen == [
        ("http://localhost:1234/api/v1/models", False),
        ("http://localhost:1234/v1/models", False),
    ]
    assert not backend.server_reachable()
    assert not backend.authentication_required()


@pytest.mark.parametrize("status_code", REDIRECT_STATUSES)
@pytest.mark.parametrize("backend_class", COMPLETION_BACKENDS)
def test_completion_refuses_redirects(monkeypatch, backend_class, status_code):
    response = _redirect_response(status_code, lines=[VALID_STREAM_LINE])
    redirect_flags = []

    def fake_post(_url, **kwargs):
        redirect_flags.append(kwargs.get("allow_redirects"))
        return response

    monkeypatch.setattr("inference.requests.post", fake_post)

    with pytest.raises(InferenceUnavailable, match=f"HTTP {status_code}") as exc_info:
        backend_class(model="qwen3.5").complete("Rewrite.", "Text.")

    assert not isinstance(exc_info.value, InferenceCancelled)
    assert REDIRECT_LOCATION not in str(exc_info.value)
    assert redirect_flags == [False]
    assert response.closed


@pytest.fixture
def redirecting_server():
    """Yield a loopback URL that redirects each POST and the redirect target hits."""
    target_hits = []

    class QuietHandler(BaseHTTPRequestHandler):
        def log_message(self, *_args):
            """Keep request lines out of the test output."""

        def read_body(self):
            return self.rfile.read(int(self.headers.get("Content-Length", 0)))

    class TargetHandler(QuietHandler):
        def do_POST(self):
            target_hits.append(self.read_body())
            body = f"{VALID_STREAM_LINE}\n".encode()
            self.send_response(200)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    target = ThreadingHTTPServer(("127.0.0.1", 0), TargetHandler)

    class RedirectHandler(QuietHandler):
        def do_POST(self):
            self.read_body()
            self.send_response(307)
            self.send_header("Location", f"http://127.0.0.1:{target.server_port}/next")
            self.send_header("Content-Length", "0")
            self.end_headers()

    source = ThreadingHTTPServer(("127.0.0.1", 0), RedirectHandler)
    servers = (target, source)
    for server in servers:
        threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        yield f"http://127.0.0.1:{source.server_port}", target_hits
    finally:
        for server in servers:
            server.shutdown()
            server.server_close()


@pytest.mark.parametrize("backend_class", COMPLETION_BACKENDS)
def test_completion_never_sends_text_to_a_redirect_target(
    redirecting_server, backend_class
):
    """A 307 keeps the POST body, so a followed redirect leaks document text."""
    base_url, target_hits = redirecting_server

    with pytest.raises(InferenceUnavailable, match="HTTP 307"):
        backend_class(base_url=base_url, model="qwen3.5").complete(
            "Rewrite.", "Private text."
        )

    assert target_hits == []


def test_lmstudio_model_preference_round_trips(tmp_path, monkeypatch):
    monkeypatch.setattr(ai_prefs, "PREFS_PATH", str(tmp_path / "ai_prefs.json"))

    saved = ai_prefs.save_prefs(
        "lmstudio",
        "2b",
        "",
        "qwen/qwen3-4b",
        "http://192.168.1.25:1234",
        "test-token",
    )

    assert saved["backend"] == "lmstudio"
    assert saved["lmstudio_model"] == "qwen/qwen3-4b"
    assert saved["lmstudio_url"] == "http://192.168.1.25:1234"
    assert saved["lmstudio_api_key"] == "test-token"
    assert ai_prefs.load_prefs() == saved
    public = ai_prefs.public_prefs(saved)
    assert "lmstudio_api_key" not in public
    assert public["lmstudio_api_key_configured"] is True


def test_saved_lmstudio_preference_selects_lmstudio_backend(tmp_path, monkeypatch):
    monkeypatch.setattr(ai_prefs, "PREFS_PATH", str(tmp_path / "ai_prefs.json"))
    ai_prefs.save_prefs(
        "lmstudio",
        "2b",
        "",
        "qwen/qwen3-4b",
        "http://192.168.1.25:1234",
    )
    monkeypatch.setattr(inference, "_backend", None)
    monkeypatch.setattr(inference, "FORCE_BACKEND", "")

    monkeypatch.setattr(
        "inference.requests.get",
        lambda url, timeout, allow_redirects: FakeResponse({"data": [{"id": "qwen/qwen3-4b"}]}),
    )

    backend = inference.get_backend(force_refresh=True)

    assert isinstance(backend, LMStudioBackend)
    assert backend.base_url == "http://192.168.1.25:1234"


def test_quality_model_preference_round_trips(tmp_path, monkeypatch):
    monkeypatch.setattr(ai_prefs, "PREFS_PATH", str(tmp_path / "ai_prefs.json"))

    saved = ai_prefs.save_prefs("bundled", "quality")

    assert saved["model_key"] == "quality"
    assert ai_prefs.load_prefs()["model_key"] == "quality"


def test_forced_bundled_backend_uses_saved_quality_tier(monkeypatch):
    monkeypatch.setattr(
        inference,
        "load_prefs",
        lambda: {"backend": "auto", "model_key": "quality"},
    )
    monkeypatch.setattr(inference, "FORCE_BACKEND", "bundled")
    monkeypatch.setattr(inference, "_backend", None)

    backend = inference.get_backend(force_refresh=True)

    assert isinstance(backend, inference.BundledBackend)
    assert backend.model_key == "quality"


def test_explicit_bundled_fallback_exposes_selected_tier(monkeypatch):
    monkeypatch.setattr(
        inference,
        "load_prefs",
        lambda: {"backend": "bundled", "model_key": "quality"},
    )
    monkeypatch.setattr(inference, "FORCE_BACKEND", "")
    monkeypatch.setattr(inference, "_backend", None)

    monkeypatch.setattr(
        inference.BundledBackend,
        "available",
        lambda backend: backend.model_key == "2b",
    )
    monkeypatch.setattr(inference.OllamaBackend, "available", lambda _backend: False)
    monkeypatch.setattr(inference.LMStudioBackend, "available", lambda _backend: False)

    backend = inference.get_backend(force_refresh=True)

    assert isinstance(backend, inference.BundledBackend)
    assert backend.model_key == "2b"


def test_bundled_generations_run_one_at_a_time():
    backend = inference.BundledBackend(model_key="0.8b")
    active = 0
    peak = 0
    guard = threading.Lock()

    class FakeSession:
        def create_chat_completion(self, **kwargs):
            nonlocal active, peak
            with guard:
                active += 1
                peak = max(peak, active)
            time.sleep(0.05)
            with guard:
                active -= 1
            return {"choices": [{"message": {"content": "[]"}}]}

    backend._llm = FakeSession()
    backend._ensure_loaded = lambda: None
    errors = []

    def run_one():
        try:
            assert backend.complete("prompt", "text") == "[]"
        except Exception as exc:  # noqa: BLE001 - collect thread errors
            errors.append(exc)

    threads = [threading.Thread(target=run_one) for _ in range(6)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=30)

    assert not errors
    assert peak == 1


def test_bundled_skips_queued_work_after_cancel():
    backend = inference.BundledBackend(model_key="0.8b")
    backend._ensure_loaded = lambda: None
    event = threading.Event()
    event.set()

    with pytest.raises(InferenceCancelled):
        backend.complete("prompt", "text", cancel_event=event)


def test_bundled_complete_does_not_retry_if_cancelled():
    backend = inference.BundledBackend(model_key="0.8b")
    event = threading.Event()
    call_count = 0

    class FailingSession:
        def create_chat_completion(self, **kwargs):
            nonlocal call_count
            call_count += 1
            event.set()
            raise RuntimeError("generation interrupted")

    backend._llm = FailingSession()
    backend._ensure_loaded = lambda: setattr(backend, "_llm", FailingSession())

    with pytest.raises(InferenceCancelled):
        backend.complete("prompt", "text", cancel_event=event)

    assert call_count == 1


def test_bundled_complete_raises_inference_cancelled_in_retry_guard():
    backend = inference.BundledBackend(model_key="0.8b")
    event = threading.Event()

    class FirstFailSession:
        def create_chat_completion(self, **kwargs):
            raise RuntimeError("first fail")

    backend._llm = FirstFailSession()

    def fake_reload():
        backend._llm = FirstFailSession()

    backend._ensure_loaded = fake_reload

    class RetryFailSession:
        def create_chat_completion(self, **kwargs):
            event.set()
            raise inference.InferenceCancelled("cancelled mid-retry")

    # In retry, completion raises InferenceCancelled
    def fake_reload_cancel():
        backend._llm = RetryFailSession()

    backend._ensure_loaded = fake_reload_cancel

    with pytest.raises(InferenceCancelled) as exc_info:
        backend.complete("prompt", "text", cancel_event=event)

    assert type(exc_info.value) is inference.InferenceCancelled


def test_bundled_complete_direct_cancellation_not_wrapped_in_unavailable():
    backend = inference.BundledBackend(model_key="0.8b")
    event = threading.Event()

    class DirectCancelSession:
        def create_chat_completion(self, **kwargs):
            raise inference.InferenceCancelled("cancelled during first call")

    backend._llm = DirectCancelSession()
    backend._ensure_loaded = lambda: None

    with pytest.raises(InferenceCancelled) as exc_info:
        backend.complete("prompt", "text", cancel_event=event)

    assert type(exc_info.value) is inference.InferenceCancelled
    assert backend._llm is None


def test_bundled_complete_streaming_cancellation_aborts_early():
    backend = inference.BundledBackend(model_key="0.8b")
    event = threading.Event()
    yielded_count = 0

    class StreamingSession:
        def create_chat_completion(self, **kwargs):
            assert kwargs.get("stream") is True

            def token_generator():
                nonlocal yielded_count
                for i in range(10):
                    yielded_count += 1
                    if i == 2:
                        event.set()
                    yield {"choices": [{"delta": {"content": f"token_{i} "}}]}

            return token_generator()

    backend._llm = StreamingSession()
    backend._ensure_loaded = lambda: None

    with pytest.raises(InferenceCancelled) as exc_info:
        backend.complete("prompt", "text", cancel_event=event)

    assert type(exc_info.value) is inference.InferenceCancelled
    assert yielded_count < 10
    assert backend._llm is None


def test_unload_active_backend_acquires_generation_lock(monkeypatch):
    unloaded = False

    class DummyBackend:
        def unload(self):
            nonlocal unloaded
            unloaded = True

    monkeypatch.setattr(inference, "_backend", DummyBackend())

    started = threading.Event()

    def try_unload():
        started.set()
        inference.unload_active_backend()

    with inference._BUNDLED_GENERATION_LOCK:
        thread = threading.Thread(target=try_unload)
        thread.start()
        assert started.wait(timeout=2)
        # Give thread time to attempt acquisition
        time.sleep(0.05)
        # Unload must not have completed while lock is held
        assert unloaded is False
        assert inference._backend is not None

    thread.join(timeout=5)
    assert unloaded is True
    assert inference._backend is None


def test_bundled_complete_assembles_streaming_tokens_byte_for_byte():
    backend = inference.BundledBackend(model_key="2b")
    expected = '[{"source": "She don\'t know", "replacement": "She doesn\'t know"}]'
    slices = [
        '[{"source": ',
        '"She ',
        "don't ",
        'know", ',
        '"replacement": ',
        '"She doesn\'t ',
        'know"}]',
    ]

    class MockStreamingSession:
        def create_chat_completion(self, **kwargs):
            def token_gen():
                for s in slices:
                    yield {"choices": [{"delta": {"content": s}}]}
            return token_gen()

    backend._llm = MockStreamingSession()
    backend._ensure_loaded = lambda: None
    result = backend.complete("prompt", "text")
    assert result == expected


def test_bundled_complete_streaming_multibyte_utf8_integrity():
    backend = inference.BundledBackend(model_key="2b")
    expected = "“Café au lait” — résumé for 🌟 and 日本語"
    slices = [
        "“Caf",
        "é au ",
        "lait” ",
        "— rés",
        "umé for ",
        "🌟 and ",
        "日",
        "本",
        "語",
    ]

    class MockUtf8Session:
        def create_chat_completion(self, **kwargs):
            def token_gen():
                for s in slices:
                    yield {"choices": [{"delta": {"content": s}}]}
            return token_gen()

    backend._llm = MockUtf8Session()
    backend._ensure_loaded = lambda: None
    result = backend.complete("prompt", "text")
    assert result == expected


def test_bundled_complete_streaming_empty_and_null_chunk_tolerance():
    backend = inference.BundledBackend(model_key="2b")
    chunks = [
        {"choices": []},
        {"choices": [{"delta": {}}]},
        {"choices": [{"delta": {"content": None}}]},
        {"choices": [{"delta": {"content": ""}}]},
        {"choices": [{"delta": {"content": "valid"}}, {"delta": {"content": "ignored"}}]},
        {"choices": [{"delta": {"content": " result"}}]},
        {"choices": []},
    ]

    class MockFringeSession:
        def create_chat_completion(self, **kwargs):
            def token_gen():
                yield from chunks
            return token_gen()

    backend._llm = MockFringeSession()
    backend._ensure_loaded = lambda: None
    result = backend.complete("prompt", "text")
    assert result == "valid result"


def test_get_loaded_bundled_model_info(monkeypatch):
    """Verify get_loaded_bundled_model_info returns residency status."""
    inference.unload_active_backend()
    info = inference.get_loaded_bundled_model_info()
    assert info["loaded"] is False
    assert info["model_key"] is None

    # Simulate loaded cache
    monkeypatch.setitem(inference._CACHED_BUNDLED_LLM, "llm", object())
    monkeypatch.setitem(inference._CACHED_BUNDLED_LLM, "key", "quality")
    monkeypatch.setitem(inference._CACHED_BUNDLED_LLM, "device", "gpu")

    loaded_info = inference.get_loaded_bundled_model_info()
    assert loaded_info["loaded"] is True
    assert loaded_info["model_key"] == "quality"
    assert loaded_info["device"] == "gpu"
    inference.unload_active_backend()


def test_ai_preference_set_unloads_on_model_change(monkeypatch, tmp_path):
    """Changing model_key in preference must immediately trigger backend unload."""

    from main import AiPreferenceRequest, ai_preference_set

    unloaded = False

    def fake_unload():
        nonlocal unloaded
        unloaded = True

    monkeypatch.setattr("main.unload_active_backend", fake_unload)
    monkeypatch.setattr(
        "main.load_prefs",
        lambda: {"backend": "bundled", "model_key": "quality", "device": "gpu"},
    )
    monkeypatch.setattr(
        "main.save_prefs",
        lambda *a, **kw: {"backend": "bundled", "model_key": "2b", "device": "gpu"},
    )
    monkeypatch.setattr("main.get_backend", lambda force_refresh=True: None)

    req = AiPreferenceRequest(backend="bundled", model_key="2b")
    ai_preference_set(req)
    assert unloaded is True


def test_ai_load_and_unload_endpoints(monkeypatch):
    """Verify /ai/load and /ai/unload endpoints report loaded residency."""
    from fastapi.testclient import TestClient

    from main import app

    with TestClient(app) as client:
        client.headers["Authorization"] = f"Bearer {app.state.auth_token}"

        with monkeypatch.context() as m:
            m.setattr(
                "main.load_bundled_model",
                lambda key=None: {
                    "loaded": True,
                    "model_key": key or "2b",
                    "device": "gpu",
                    "limit_vram": True,
                },
            )
            resp = client.post("/ai/load", json={"model_key": "2b"})
            assert resp.status_code == 200
            assert resp.json()["loaded"] is True
            assert resp.json()["model_key"] == "2b"

        with monkeypatch.context() as m:
            unloaded_called = False

            def mock_unload():
                nonlocal unloaded_called
                unloaded_called = True

            m.setattr("main.unload_active_backend", mock_unload)
            resp = client.post("/ai/unload")
            assert resp.status_code == 200
            assert resp.json()["unloaded"] == "llm"
            assert unloaded_called is True


def test_idle_timeout_unloads_active_bundled_model(monkeypatch):
    """Verify that idle check unloads model only after timeout expires."""
    import time

    import inference

    unloaded = False

    def fake_unload():
        nonlocal unloaded
        unloaded = True

    monkeypatch.setattr(inference, "unload_active_backend", fake_unload)

    # When no model is loaded, idle check does not unload.
    inference._CACHED_BUNDLED_LLM["llm"] = None
    inference._LAST_AI_ACTIVITY_TIME = time.time() - 400.0
    assert inference.check_and_unload_idle_backend(idle_threshold=300.0) is False
    assert unloaded is False

    # When model is loaded and activity is recent, idle check does not unload.
    inference._CACHED_BUNDLED_LLM["llm"] = object()
    inference._LAST_AI_ACTIVITY_TIME = time.time() - 50.0
    assert inference.check_and_unload_idle_backend(idle_threshold=300.0) is False
    assert unloaded is False

    # When model is loaded and timeout has expired, idle check unloads model.
    inference._LAST_AI_ACTIVITY_TIME = time.time() - 350.0
    assert inference.check_and_unload_idle_backend(idle_threshold=300.0) is True
    assert unloaded is True

    # Cleanup state
    inference._CACHED_BUNDLED_LLM["llm"] = None
    inference._LAST_AI_ACTIVITY_TIME = 0.0


def test_strip_think_removes_paired_blocks_and_keeps_unclosed_text():
    assert inference.strip_think("Hello <think>secret</think> world") == "Hello world"
    assert inference.strip_think("<think>only</think>") == ""
    assert inference.strip_think("no tags") == "no tags"
    assert inference.strip_think("<think>unclosed") == "<think>unclosed"
    assert inference.strip_think("<think>a<think>b</think>c") == "c"
    assert inference.strip_think("<think>one</think>\n\nVisible") == "Visible"


def test_strip_think_is_linear_on_repeated_open_tags():
    payload = "<think>" * 20000
    started = time.perf_counter()
    result = inference.strip_think(payload)
    elapsed = time.perf_counter() - started
    assert result == payload
    assert elapsed < 0.25


def _install_fake_llama_cpp(monkeypatch, *, set_abort=None, llama_factory=None):
    """Register a stub llama_cpp module so tests do not require native wheels."""
    import ctypes
    from types import SimpleNamespace

    fake_mod = SimpleNamespace(
        ggml_abort_callback=ctypes.CFUNCTYPE(ctypes.c_bool, ctypes.c_void_p),
        llama_set_abort_callback=set_abort or (lambda *_args: None),
        Llama=llama_factory,
    )
    monkeypatch.setitem(sys.modules, "llama_cpp", fake_mod)
    return fake_mod


def _patch_bundled_loader(monkeypatch, factory, *, set_abort=None):
    """Stub disk prefs, model lookup, and llama_cpp so _ensure_loaded exercises real caching."""
    _install_fake_llama_cpp(monkeypatch, set_abort=set_abort, llama_factory=factory)
    monkeypatch.setattr(inference, "is_model_file_available", lambda _key: True)
    monkeypatch.setattr(inference, "model_path", lambda _key: "fake-model.gguf")
    # No model file exists here. test_model_integrity.py covers the digest check.
    monkeypatch.setattr(inference, "verify_model_file", lambda _path: True)
    monkeypatch.setattr(
        inference,
        "load_prefs",
        lambda: {
            "backend": "bundled",
            "model_key": "2b",
            "device": "cpu",
            "limit_vram_offload": False,
        },
    )


def test_bundled_complete_resets_abort_callback_after_cancel_and_keeps_noop_alive(monkeypatch):
    """Cancellation must reset ctx to a persistent no-op callback even when _llm is cleared."""
    import ctypes
    import gc
    import weakref

    inference.unload_active_backend()
    fake_ctx = ctypes.c_void_p(0xCAFEBABE)
    callback_calls = []

    def capture_set_abort(ctx, cb, _data):
        callback_calls.append((ctx, cb, weakref.ref(cb)))

    _install_fake_llama_cpp(monkeypatch, set_abort=capture_set_abort)

    event = threading.Event()

    class CancellingSession:
        ctx = fake_ctx

        def create_chat_completion(self, **kwargs):
            event.set()
            raise RuntimeError("llama_decode returned 2")

    session = CancellingSession()
    backend = inference.BundledBackend(model_key="2b")
    backend._llm = session
    backend._ensure_loaded = lambda: None
    monkeypatch.setitem(inference._CACHED_BUNDLED_LLM, "llm", session)

    with pytest.raises(InferenceCancelled):
        backend.complete("prompt", "text", cancel_event=event)

    gc.collect()
    assert len(callback_calls) == 2
    assert callback_calls[0][1] is not callback_calls[1][1]
    assert callback_calls[1][2]() is not None
    assert inference._CACHED_BUNDLED_LLM["llm"] is None
    inference.unload_active_backend()


def test_bundled_complete_keeps_noop_abort_alive_after_success(monkeypatch):
    """A successful run must leave ctx pointing at a live no-op callback after return."""
    import ctypes
    import gc
    import weakref

    inference.unload_active_backend()
    callback_calls = []

    def capture_set_abort(_ctx, cb, _data):
        callback_calls.append(weakref.ref(cb))

    _install_fake_llama_cpp(monkeypatch, set_abort=capture_set_abort)

    class OkSession:
        ctx = ctypes.c_void_p(0xCAFEBABE)

        def create_chat_completion(self, **kwargs):
            return {"choices": [{"message": {"content": "ok"}}]}

    backend = inference.BundledBackend(model_key="2b")
    backend._llm = OkSession()
    backend._ensure_loaded = lambda: None

    assert backend.complete("prompt", "text") == "ok"
    gc.collect()
    assert len(callback_calls) == 2
    assert callback_calls[-1]() is not None
    inference.unload_active_backend()


def test_bundled_complete_evicts_broken_session_before_retry_and_recovers(monkeypatch):
    """A failing session must be evicted from the global cache so retry loads a fresh one."""
    inference.unload_active_backend()
    created = []

    class RecoveringLlama:
        _chat_handlers = {}
        chat_format = "chatml"
        chat_handler = None
        ctx = None

        def __init__(self, **_kwargs):
            self.session_id = len(created) + 1
            created.append(self)

        def create_chat_completion(self, **_kwargs):
            if self.session_id == 1:
                raise OSError("wedged session")
            return {"choices": [{"message": {"content": f"recovered-{self.session_id}"}}]}

    _patch_bundled_loader(monkeypatch, lambda **kw: RecoveringLlama(**kw))

    backend = inference.BundledBackend(model_key="2b")
    result = backend.complete("Rewrite", "Hello")

    assert result == "recovered-2"
    assert len(created) == 2
    assert inference._CACHED_BUNDLED_LLM["llm"] is created[1]
    inference.unload_active_backend()


def test_bundled_complete_evicts_broken_session_after_retry_failure(monkeypatch):
    """Even when retry also fails, the broken session must not stay cached for future calls."""
    import ctypes

    inference.unload_active_backend()
    abort_calls = []
    created = []

    class FlakyTwoLoadLlama:
        _chat_handlers = {}
        chat_format = "chatml"
        chat_handler = None

        def __init__(self, **_kwargs):
            self.session_id = len(created) + 1
            self.ctx = ctypes.c_void_p(0x1000 + self.session_id)
            created.append(self)

        def create_chat_completion(self, **_kwargs):
            if self.session_id <= 2:
                raise OSError(f"broken-{self.session_id}")
            return {"choices": [{"message": {"content": "healthy-3"}}]}

    _patch_bundled_loader(
        monkeypatch,
        lambda **kw: FlakyTwoLoadLlama(**kw),
        set_abort=lambda ctx, cb, _d: abort_calls.append((ctx.value, cb)),
    )

    with pytest.raises(InferenceUnavailable):
        inference.BundledBackend(model_key="2b").complete("Rewrite", "First")

    assert len(created) == 2
    assert inference._CACHED_BUNDLED_LLM["llm"] is None
    # Both session #1 and retry session #2 must have had abort callback reset before eviction.
    assert [c[0] for c in abort_calls] == [0x1001, 0x1001, 0x1002, 0x1002]

    # Next call recovers cleanly with session #3.
    assert inference.BundledBackend(model_key="2b").complete("Rewrite", "Second") == "healthy-3"
    assert len(created) == 3
    inference.unload_active_backend()


def test_get_backend_never_returns_none_during_concurrent_unload(monkeypatch):
    """Concurrent unload_active_backend must not cause get_backend() to return None."""
    import inspect

    inference.unload_active_backend()
    monkeypatch.setattr(inference, "_backend", inference.BundledBackend(model_key="2b"))
    monkeypatch.setattr(
        inference,
        "load_prefs",
        lambda: {
            "backend": "bundled",
            "model_key": "2b",
            "ollama_model": "",
            "lmstudio_model": "",
            "lmstudio_url": "",
        },
    )
    monkeypatch.setattr(inference.BundledBackend, "available", lambda _self: True)

    entered = threading.Event()
    proceed = threading.Event()
    code_obj = inference.get_backend.__code__
    lines, start_line = inspect.getsourcelines(inference.get_backend)
    target_line = start_line + next(
        idx for idx, src in enumerate(lines) if "return cached" in src or "return _backend" in src
    )

    def pause_before_return(frame, event, _arg):
        if event == "line" and frame.f_code is code_obj and frame.f_lineno == target_line:
            if not entered.is_set():
                entered.set()
                proceed.wait(timeout=2.0)
        return pause_before_return

    out = {}

    def read_backend():
        sys.settrace(pause_before_return)
        try:
            out["backend"] = inference.get_backend()
        finally:
            sys.settrace(None)

    thread = threading.Thread(target=read_backend)
    thread.start()
    assert entered.wait(timeout=2.0)

    unload_done = threading.Event()

    def unload_and_signal():
        inference.unload_active_backend()
        unload_done.set()

    unloader = threading.Thread(target=unload_and_signal)
    unloader.start()
    # Give unload a beat to reach _BACKEND_LOCK (if guarded) before resuming reader.
    time.sleep(0.03)
    proceed.set()

    thread.join(timeout=2.0)
    unloader.join(timeout=2.0)
    assert unload_done.is_set()
    assert out["backend"] is not None
    inference.unload_active_backend()


def test_get_backend_stale_probe_does_not_clobber_newer_preference(monkeypatch):
    """A slow backend probe from an old preference must not overwrite a newer selection."""
    inference.unload_active_backend()
    probe_started = threading.Event()
    allow_probe_finish = threading.Event()
    current_prefs = {
        "backend": "ollama",
        "model_key": "2b",
        "ollama_model": "",
        "lmstudio_model": "",
        "lmstudio_url": "",
    }

    def slow_ollama_available(_self):
        probe_started.set()
        allow_probe_finish.wait(timeout=2.0)
        return True

    monkeypatch.setattr(inference, "load_prefs", lambda: dict(current_prefs))
    monkeypatch.setattr(inference.OllamaBackend, "available", slow_ollama_available)
    monkeypatch.setattr(inference.LMStudioBackend, "available", lambda _self: False)
    monkeypatch.setattr(inference.BundledBackend, "available", lambda _self: True)

    stale_thread = threading.Thread(
        target=lambda: inference.get_backend(force_refresh=True)
    )
    stale_thread.start()
    assert probe_started.wait(timeout=2.0)

    current_prefs["backend"] = "bundled"
    inference.unload_active_backend()
    newer = inference.get_backend(force_refresh=True)
    assert isinstance(newer, inference.BundledBackend)

    allow_probe_finish.set()
    stale_thread.join(timeout=2.0)

    assert isinstance(inference.get_backend(), inference.BundledBackend)
    inference.unload_active_backend()


def test_load_bundled_model_completes_without_deadlock(monkeypatch):
    """Calling get_backend inside load_bundled_model must not deadlock on generation lock."""
    inference.unload_active_backend()
    monkeypatch.setattr(
        inference,
        "load_prefs",
        lambda: {
            "backend": "bundled",
            "model_key": "2b",
            "ollama_model": "",
            "lmstudio_model": "",
            "lmstudio_url": "",
        },
    )
    monkeypatch.setattr(inference.BundledBackend, "available", lambda _self: True)
    monkeypatch.setattr(inference.BundledBackend, "_ensure_loaded", lambda _self: None)

    result = inference.load_bundled_model()
    assert result["loaded"] is False
    assert isinstance(inference.get_backend(), inference.BundledBackend)
    inference.unload_active_backend()

