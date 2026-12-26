"""Extension CORS handshake and /extension/ping.

The extension uses the same FastAPI sidecar as the desktop app.
- Chrome: a pinned extension origin derived from the manifest `key`.
- Firefox: a strict CORS regex for per-profile moz-extension UUID origins.
  Firefox never gets a token from /auth/handshake. It must pair with a
  desktop-generated one-time code through /auth/pair.
- The /extension/ping endpoint proves the caller is Lexicon.
"""

import re
import sys
import threading
import time
from pathlib import Path

import pytest
from fastapi import Request

# Allow importing backend modules when tests run from repo root.
BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

# extension_id.py must not live in extension/chrome/: Chrome refuses to
# load unpacked extensions from folders with _-prefixed entries.
EXTENSION_TOOLS_DIR = BACKEND_DIR.parent / "extension" / "tools"
if str(EXTENSION_TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(EXTENSION_TOOLS_DIR))

from extension_id import extension_id_from_key, manifest_key  # noqa: E402

import main  # noqa: E402

CHROME_MANIFEST = EXTENSION_TOOLS_DIR.parent / "chrome" / "manifest.json"
CHROME_ORIGIN_PREFIX = "chrome-extension://"


def test_cors_origins_pin_chrome_id_derived_from_manifest_key():
    """The pinned origin must be exactly the ID the manifest's key produces —
    if one changes without the other, the dev-loaded build stops working."""
    expected = f"{CHROME_ORIGIN_PREFIX}{extension_id_from_key(manifest_key(CHROME_MANIFEST))}"
    pinned = [o for o in main._cors_origins() if o.startswith(CHROME_ORIGIN_PREFIX)]
    assert pinned == [expected]


def test_cors_origins_keep_desktop_origins_without_dev_origins():
    expected_chrome = (
        f"{CHROME_ORIGIN_PREFIX}{extension_id_from_key(manifest_key(CHROME_MANIFEST))}"
    )
    assert set(main._cors_origins()) == {
        "tauri://localhost",
        "http://tauri.localhost",
        "https://tauri.localhost",
        expected_chrome,
    }


def test_cors_origin_regex_includes_dev_origins_only_with_dev_flag(monkeypatch):
    """CORS still admits Firefox origins for paired API requests, not token grants."""
    monkeypatch.delenv("LEXICON_DEV_ORIGINS", raising=False)
    packaged = re.compile(main._cors_origin_regex())
    firefox_origin = "moz-extension://9a08d798-af1b-4572-95ab-9d6866517ade"
    assert packaged.fullmatch(firefox_origin)
    assert main._handshake_origin_scope(firefox_origin) is None
    assert not packaged.fullmatch("http://localhost:5173")

    monkeypatch.setenv("LEXICON_DEV_ORIGINS", "1")
    dev = re.compile(main._cors_origin_regex())
    assert dev.fullmatch(firefox_origin)
    assert dev.fullmatch("http://localhost:5173")
    assert dev.fullmatch("http://127.0.0.1:54321")
    assert not dev.fullmatch("https://evil.example")


def test_cors_origins_have_no_wildcards():
    for origin in main._cors_origins():
        assert "*" not in origin


def test_cors_origins_env_override_appends_and_dedupes(monkeypatch):
    monkeypatch.setenv(
        "LEXICON_EXTENSION_ORIGINS",
        "chrome-extension://aaaa, moz-extension://bbbb ,chrome-extension://aaaa",
    )
    origins = main._cors_origins()
    assert origins[-2:] == ["chrome-extension://aaaa", "moz-extension://bbbb"]
    assert len(origins) == len(set(origins))


def test_cors_origins_ignore_blank_env_override(monkeypatch):
    baseline = main._cors_origins()
    monkeypatch.setenv("LEXICON_EXTENSION_ORIGINS", " ,  ")
    assert main._cors_origins() == baseline


def test_extension_origin_regex_matches_firefox_uuid_only():
    """The regex is a CORS filter only. It does not grant handshake tokens."""
    uuid = "9a08d798-af1b-4572-95ab-9d6866517ade"
    origin = f"moz-extension://{uuid}"
    assert re.fullmatch(main.EXTENSION_ORIGIN_REGEX, origin)
    assert main._handshake_origin_scope(origin) is None

    # Not a UUID shape, not hex, and not a Chrome origin.
    assert re.fullmatch(main.EXTENSION_ORIGIN_REGEX, "moz-extension://" + "0" * 36) is None
    assert (
        re.fullmatch(
            main.EXTENSION_ORIGIN_REGEX,
            "moz-extension://zzzzzzzz-zzzz-zzzz-zzzz-zzzzzzzzzzzz",
        )
        is None
    )
    assert re.fullmatch(main.EXTENSION_ORIGIN_REGEX, "chrome-extension://anything") is None


def test_extension_ping_reports_lexicon():
    assert main.extension_ping() == {"ok": True, "app": "lexicon"}


def test_transform_job_cancel_closes_active_response():
    class Response:
        def __init__(self):
            self.closed = False

        def close(self):
            self.closed = True

    job = main._TransformJob()
    response = Response()
    job.set_response(response)
    job.cancel()

    assert job.cancel_event.is_set()
    assert response.closed is True


def test_transform_job_closes_response_attached_after_cancel():
    class Response:
        def __init__(self):
            self.closed = False

        def close(self):
            self.closed = True

    job = main._TransformJob()
    job.cancel()
    response = Response()
    job.set_response(response)

    assert response.closed is True


def test_transform_cancel_endpoint_signals_active_job(monkeypatch):
    started = threading.Event()
    result = {}

    class Backend:
        def complete(self, prompt, text, **opts):
            started.set()
            while not opts["cancel_event"].is_set():
                time.sleep(0.001)
            raise main.InferenceCancelled("Transform cancelled.")

    monkeypatch.setattr(main, "get_backend", lambda: Backend())
    # Direct calls skip the auth middleware, so set the caller here.
    http_request = Request({"type": "http"})
    http_request.state.principal = "test-principal"
    request_id = "cancel-test"
    thread = threading.Thread(
        target=lambda: result.setdefault(
            "response",
            main.transform(
                main.TransformRequest(
                    prompt="Rewrite.",
                    text="Text.",
                    request_id=request_id,
                ),
                http_request,
            ),
        ),
        # A failed cancel leaves the stub backend in its loop. A daemon thread
        # lets pytest report that failure and exit.
        daemon=True,
    )
    thread.start()
    assert started.wait(1)

    assert main.transform_cancel(
        main.TransformCancelRequest(request_id=request_id), http_request
    ) == {"cancelled": True, "request_id": request_id}
    thread.join(1)

    assert not thread.is_alive()
    assert result["response"].status_code == 499


def test_extension_id_shape_and_stability():
    """The manifest key must keep producing the same well-formed 32-char ID."""
    first = extension_id_from_key(manifest_key(CHROME_MANIFEST))
    second = extension_id_from_key(manifest_key(CHROME_MANIFEST))
    assert first == second
    assert len(first) == 32
    assert set(first) <= set("abcdefghijklmnop")


def test_extension_id_rejects_garbage_keys():
    with pytest.raises(ValueError):
        extension_id_from_key("not base64!!!")
    with pytest.raises(ValueError):
        extension_id_from_key("")
