"""LM Studio URL validation and API-key invalidation tests."""

import json
import sys
from pathlib import Path

import pytest

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import ai_prefs  # noqa: E402
import inference  # noqa: E402
import main  # noqa: E402


def _prefs_path(tmp_path, monkeypatch):
    path = tmp_path / "ai_prefs.json"
    monkeypatch.setattr(ai_prefs, "PREFS_PATH", str(path))
    return path


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("", ""),
        ("http://localhost:1234", "http://localhost:1234"),
        ("HTTP://LOCALHOST:1234/", "http://localhost:1234"),
        ("http://localhost:1234/v1", "http://localhost:1234"),
        ("http://localhost:1234/api/v1/", "http://localhost:1234"),
        ("https://example.com/api/v1", "https://example.com"),
        ("https://example.com:443/proxy/v1/", "https://example.com/proxy"),
        ("http://localhost:80/v1", "http://localhost"),
        ("http://[::1]:1234/v1", "http://[::1]:1234"),
    ],
)
def test_normalize_lmstudio_url_accepts_and_normalizes_http_urls(raw, expected):
    assert ai_prefs.normalize_lmstudio_url(raw) == expected


@pytest.mark.parametrize(
    "bad_url",
    [
        "ftp://localhost:1234",
        "file:///etc/passwd",
        "javascript:alert(1)",
        "ws://localhost:1234",
        "//localhost:1234",
        "http://user:pass@localhost:1234",
        "http://user@localhost:1234",
        "http://localhost:1234\n",
        "http://localhost:1234\x00",
        "http://localhost:1234\r\nX-Injected: 1",
        "\x01http://localhost:1234",
        "http:///missing-host",
        "http://localhost:not-a-port",
        "http://localhost:1234?query=1",
        "http://localhost:1234#fragment",
        "localhost:1234",
    ],
)
def test_save_prefs_rejects_invalid_lmstudio_url(tmp_path, monkeypatch, bad_url):
    path = _prefs_path(tmp_path, monkeypatch)
    with pytest.raises(ValueError):
        ai_prefs.save_prefs("lmstudio", "2b", lmstudio_url=bad_url)
    assert not path.exists()


def test_load_prefs_normalizes_stored_lmstudio_url(tmp_path, monkeypatch):
    path = _prefs_path(tmp_path, monkeypatch)
    payload = {
        "backend": "lmstudio",
        "model_key": "2b",
        "lmstudio_url": "HTTP://LOCALHOST:1234/api/v1/",
        "lmstudio_api_key": "sk-stored",
    }
    path.write_text(json.dumps(payload), encoding="utf-8")

    loaded = ai_prefs.load_prefs()

    assert loaded["lmstudio_url"] == "http://localhost:1234"
    assert loaded["lmstudio_api_key"] == "sk-stored"


def test_load_prefs_clears_key_when_stored_url_is_invalid(tmp_path, monkeypatch):
    path = _prefs_path(tmp_path, monkeypatch)
    payload = {
        "backend": "lmstudio",
        "model_key": "2b",
        "lmstudio_url": "file:///etc/passwd",
        "lmstudio_api_key": "sk-stored",
    }
    path.write_text(json.dumps(payload), encoding="utf-8")

    loaded = ai_prefs.load_prefs()

    assert loaded["lmstudio_url"] == ""
    assert loaded["lmstudio_api_key"] == ""


def test_changing_lmstudio_url_without_key_clears_saved_key(tmp_path, monkeypatch):
    _prefs_path(tmp_path, monkeypatch)
    ai_prefs.save_prefs(
        "lmstudio",
        "2b",
        lmstudio_url="http://localhost:1234",
        lmstudio_api_key="sk-old-key",
    )

    saved = ai_prefs.save_prefs(
        "lmstudio",
        "2b",
        lmstudio_url="https://attacker.example:8443",
    )

    assert saved["lmstudio_url"] == "https://attacker.example:8443"
    assert saved["lmstudio_api_key"] == ""
    assert ai_prefs.public_prefs(saved)["lmstudio_api_key_configured"] is False


def test_changing_lmstudio_url_with_replacement_key_uses_replacement(tmp_path, monkeypatch):
    _prefs_path(tmp_path, monkeypatch)
    ai_prefs.save_prefs(
        "lmstudio",
        "2b",
        lmstudio_url="http://localhost:1234",
        lmstudio_api_key="sk-old-key",
    )

    saved = ai_prefs.save_prefs(
        "lmstudio",
        "2b",
        lmstudio_url="https://new.example",
        lmstudio_api_key="sk-new-key",
    )

    assert saved["lmstudio_url"] == "https://new.example"
    assert saved["lmstudio_api_key"] == "sk-new-key"


@pytest.mark.parametrize(
    "same_url",
    [
        "http://localhost:1234",
        "http://localhost:1234/",
        "http://LOCALHOST:1234/v1",
        "http://localhost:1234/api/v1/",
    ],
)
def test_saving_same_normalized_url_preserves_saved_key(tmp_path, monkeypatch, same_url):
    _prefs_path(tmp_path, monkeypatch)
    ai_prefs.save_prefs(
        "lmstudio",
        "2b",
        lmstudio_url="http://localhost:1234",
        lmstudio_api_key="sk-keep",
    )

    saved = ai_prefs.save_prefs("lmstudio", "2b", lmstudio_url=same_url)

    assert saved["lmstudio_api_key"] == "sk-keep"


def test_saving_unrelated_preferences_preserves_remote_url_and_key(tmp_path, monkeypatch):
    _prefs_path(tmp_path, monkeypatch)
    ai_prefs.save_prefs(
        "lmstudio",
        "2b",
        lmstudio_url="http://192.168.1.25:1234",
        lmstudio_api_key="sk-keep",
    )

    saved = ai_prefs.save_prefs(
        "bundled",
        "quality",
        device="cpu",
        proofreading_language="fr",
    )

    assert saved["backend"] == "bundled"
    assert saved["lmstudio_url"] == "http://192.168.1.25:1234"
    assert saved["lmstudio_api_key"] == "sk-keep"


def test_saving_unrelated_preferences_preserves_empty_url_and_key(tmp_path, monkeypatch):
    _prefs_path(tmp_path, monkeypatch)
    ai_prefs.save_prefs(
        "lmstudio",
        "2b",
        lmstudio_url="",
        lmstudio_api_key="sk-local",
    )

    saved = ai_prefs.save_prefs(
        "bundled",
        "quality",
        device="cpu",
        proofreading_language="fr",
    )

    assert saved["backend"] == "bundled"
    assert saved["lmstudio_url"] == ""
    assert saved["lmstudio_api_key"] == "sk-local"


def test_switching_between_empty_and_explicit_default_url_preserves_key(
    tmp_path, monkeypatch
):
    _prefs_path(tmp_path, monkeypatch)
    ai_prefs.save_prefs(
        "lmstudio",
        "2b",
        lmstudio_url="",
        lmstudio_api_key="sk-local",
    )

    saved = ai_prefs.save_prefs(
        "lmstudio",
        "2b",
        lmstudio_url="http://localhost:1234",
    )

    assert saved["lmstudio_url"] == "http://localhost:1234"
    assert saved["lmstudio_api_key"] == "sk-local"


def test_switching_from_explicit_default_to_empty_url_preserves_key(
    tmp_path, monkeypatch
):
    _prefs_path(tmp_path, monkeypatch)
    ai_prefs.save_prefs(
        "lmstudio",
        "2b",
        lmstudio_url="http://localhost:1234",
        lmstudio_api_key="sk-local",
    )

    saved = ai_prefs.save_prefs("lmstudio", "2b", lmstudio_url="")

    assert saved["lmstudio_url"] == ""
    assert saved["lmstudio_api_key"] == "sk-local"


def test_explicit_empty_url_clears_key_when_previous_url_was_remote(tmp_path, monkeypatch):
    _prefs_path(tmp_path, monkeypatch)
    ai_prefs.save_prefs(
        "lmstudio",
        "2b",
        lmstudio_url="http://192.168.1.25:1234",
        lmstudio_api_key="sk-remote",
    )

    saved = ai_prefs.save_prefs("lmstudio", "2b", lmstudio_url="")

    assert saved["lmstudio_url"] == ""
    assert saved["lmstudio_api_key"] == ""


def test_ai_preference_endpoint_rejects_invalid_url_before_probing(tmp_path, monkeypatch):
    _prefs_path(tmp_path, monkeypatch)
    ai_prefs.save_prefs(
        "lmstudio",
        "2b",
        lmstudio_url="http://localhost:1234",
        lmstudio_api_key="sk-existing",
    )

    def fail_if_probed(*_args, **_kwargs):
        raise AssertionError("get_backend must not run for an invalid URL")

    monkeypatch.setattr(main, "get_backend", fail_if_probed)
    response = main.ai_preference_set(
        main.AiPreferenceRequest(
            backend="lmstudio",
            model_key="2b",
            lmstudio_url="file:///etc/passwd",
        )
    )

    assert response.status_code == 400
    body = json.loads(response.body.decode())
    assert body["error"] == "invalid_lmstudio_url"
    current = ai_prefs.load_prefs()
    assert current["lmstudio_url"] == "http://localhost:1234"
    assert current["lmstudio_api_key"] == "sk-existing"


def test_changing_url_clears_key_before_new_host_probe(tmp_path, monkeypatch):
    _prefs_path(tmp_path, monkeypatch)
    ai_prefs.save_prefs(
        "lmstudio",
        "2b",
        lmstudio_url="http://127.0.0.1:1234",
        lmstudio_api_key="sk-old-secret",
    )

    calls = []

    class FakeResponse:
        status_code = 200

        def __init__(self, payload):
            self._payload = payload

        def raise_for_status(self):
            return None

        def json(self):
            return self._payload

    def fake_get(url, **kwargs):
        calls.append((url, kwargs))
        return FakeResponse({"models": []})

    monkeypatch.setattr(inference, "_backend", None)
    monkeypatch.setattr(inference, "FORCE_BACKEND", "")
    monkeypatch.setattr(inference.requests, "get", fake_get)
    monkeypatch.setattr(main, "unload_active_backend", lambda: None)

    main.ai_preference_set(
        main.AiPreferenceRequest(
            backend="lmstudio",
            model_key="2b",
            lmstudio_url="http://127.0.0.1:9999",
        )
    )

    saved = ai_prefs.load_prefs()
    assert saved["lmstudio_url"] == "http://127.0.0.1:9999"
    assert saved["lmstudio_api_key"] == ""
    new_host_calls = [
        kwargs for url, kwargs in calls if url.startswith("http://127.0.0.1:9999")
    ]
    assert new_host_calls
    for kwargs in new_host_calls:
        headers = kwargs.get("headers") or {}
        assert "Authorization" not in headers
    assert all("sk-old-secret" not in str(kwargs) for _url, kwargs in calls)
