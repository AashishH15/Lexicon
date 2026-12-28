"""Tests for Lexicon's LanguageTool HTTP client and process lifecycle."""

import json
import subprocess
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from http.client import RemoteDisconnected
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs

import pytest
import requests

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import languagetool  # noqa: E402


class FakeProcess:
    def __init__(self):
        self.running = True
        self.terminated = False
        self.killed = False
        self.pid = None

    def poll(self):
        return None if self.running else 1

    def terminate(self):
        self.running = False
        self.terminated = True

    def kill(self):
        self.running = False
        self.killed = True

    def wait(self, timeout=None):
        del timeout
        self.running = False
        return 0


@pytest.fixture(autouse=True)
def reset_languagetool_state(monkeypatch):
    languagetool.close_tool()
    monkeypatch.setattr(languagetool, "CHECK_URL", None)
    monkeypatch.setattr(languagetool, "_server_process", None)
    monkeypatch.setattr(languagetool, "_server_url", None)
    monkeypatch.setattr(languagetool, "_warm", False)
    monkeypatch.setattr(languagetool, "_restart_blocked_until", 0.0)
    yield
    languagetool.close_tool()


@pytest.fixture
def fake_language_tool_server():
    requests_seen = []

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_args):
            pass

        def do_GET(self):
            if self.path != "/v2/languages":
                self.send_response(404)
                self.end_headers()
                return
            body = json.dumps([{"name": "English", "code": "en-US"}]).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_POST(self):
            length = int(self.headers.get("Content-Length", "0"))
            payload = self.rfile.read(length)
            values = parse_qs(payload.decode("utf-8"), keep_blank_values=True)
            requests_seen.append(values)
            body = json.dumps(
                {
                    "matches": [
                        {
                            "offset": 0,
                            "length": 3,
                            "message": "Test match",
                            "replacements": [{"value": "The"}],
                            "rule": {"id": "TEST_RULE", "description": "Test"},
                        }
                    ]
                }
            ).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield f"http://127.0.0.1:{server.server_port}", requests_seen
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=2)


def test_http_client_posts_form_data_and_normalizes_response(
    monkeypatch, fake_language_tool_server
):
    base_url, requests_seen = fake_language_tool_server
    monkeypatch.setattr(languagetool, "CHECK_URL", f"{base_url}/v2/check")

    matches = languagetool.check_text("The + emoji 😀", "en-US")

    assert matches[0] == {
        "offset": 0,
        "length": 3,
        "message": "Test match",
        "replacements": ["The"],
        "rule": {"id": "TEST_RULE", "description": "Test"},
    }
    assert requests_seen[0]["text"] == ["The + emoji 😀"]
    assert requests_seen[0]["language"] == ["en-US"]
    assert requests_seen[0]["level"] == ["picky"]
    assert "disabledRules" not in requests_seen[0]


def test_http_client_sends_disabled_rules_when_blocklist_is_set(
    monkeypatch, fake_language_tool_server
):
    base_url, requests_seen = fake_language_tool_server
    monkeypatch.setattr(languagetool, "CHECK_URL", f"{base_url}/v2/check")
    monkeypatch.setattr(languagetool, "DISABLED_RULES", ("TEST_RULE", "OTHER_RULE"))

    languagetool._post_check(f"{base_url}/v2/check", "text", "en-US")

    assert requests_seen[0]["disabledRules"] == ["TEST_RULE,OTHER_RULE"]


def test_http_client_supports_server_url_with_v2_suffix(
    monkeypatch, fake_language_tool_server
):
    base_url, requests_seen = fake_language_tool_server
    monkeypatch.setattr(languagetool, "CHECK_URL", f"{base_url}/v2/check")

    assert languagetool._post_check(f"{base_url}/v2/check", "text", "en-GB")
    assert requests_seen[0]["language"] == ["en-GB"]


def test_http_client_handles_concurrent_requests(monkeypatch, fake_language_tool_server):
    base_url, requests_seen = fake_language_tool_server
    monkeypatch.setattr(languagetool, "CHECK_URL", f"{base_url}/v2/check")

    with ThreadPoolExecutor(max_workers=12) as executor:
        results = list(
            executor.map(
                lambda index: languagetool.check_text(f"Text {index}", "en-US"),
                range(24),
            )
        )

    assert len(results) == 24
    assert len(requests_seen) == 24


def test_http_client_handles_empty_and_large_text(
    monkeypatch, fake_language_tool_server
):
    base_url, requests_seen = fake_language_tool_server
    monkeypatch.setattr(languagetool, "CHECK_URL", f"{base_url}/v2/check")
    texts = ["", "x" * 100_000]

    for text in texts:
        languagetool._post_check(languagetool.CHECK_URL, text, "en-US")

    assert [request["text"][0] for request in requests_seen] == texts


def test_http_error_is_propagated(monkeypatch):
    class ErrorResponse:
        def raise_for_status(self):
            raise requests.HTTPError("LanguageTool unavailable")

    monkeypatch.setattr(languagetool.requests, "post", lambda *_args, **_kwargs: ErrorResponse())

    with pytest.raises(requests.HTTPError, match="unavailable"):
        languagetool._post_check("http://127.0.0.1:1/v2/check", "text", "en-US")


def test_http_timeout_is_propagated(monkeypatch):
    def timeout(*_args, **_kwargs):
        raise requests.Timeout("LanguageTool timed out")

    monkeypatch.setattr(languagetool.requests, "post", timeout)

    with pytest.raises(requests.Timeout, match="timed out"):
        languagetool._post_check("http://127.0.0.1:1/v2/check", "text", "en-US")


def test_readiness_probe_waits_for_http_server(fake_language_tool_server):
    base_url, _requests_seen = fake_language_tool_server

    languagetool._wait_for_server(FakeProcess(), base_url)


def test_readiness_probe_reports_exit_code_on_early_exit():
    process = FakeProcess()
    process.running = False

    with pytest.raises(RuntimeError, match=r"exited before becoming ready \(exit code 1\)"):
        languagetool._wait_for_server(process, "http://127.0.0.1:1")


@pytest.mark.parametrize(
    "result",
    [
        None,
        [],
        {"matches": "invalid"},
        {"matches": [None]},
        {"matches": [{"rule": "invalid"}]},
    ],
)
def test_normalize_rejects_malformed_responses(result):
    with pytest.raises(RuntimeError):
        languagetool._normalize(result)


def test_normalize_preserves_unicode_offsets():
    result = {
        "matches": [
            {
                "offset": 7,
                "length": 3,
                "message": "Use a different word",
                "replacements": [],
                "rule": {"id": "RULE", "description": "Description"},
            }
        ]
    }

    assert languagetool._normalize(result)[0]["offset"] == 7
    assert languagetool._normalize(result)[0]["length"] == 3


def test_normalize_caps_matches_preserving_order():
    total = 5_500
    result = {
        "matches": [
            {
                "offset": index,
                "length": 1,
                "message": f"Issue {index}",
                "replacements": [],
                "rule": {"id": "RULE", "description": "Description"},
            }
            for index in range(total)
        ]
    }

    normalized = languagetool._normalize(result)

    assert len(normalized) == 5_000
    assert [item["offset"] for item in normalized] == list(range(5_000))
    assert normalized[0]["message"] == "Issue 0"
    assert normalized[-1]["message"] == "Issue 4999"


def test_ignore_dictionary_handles_utf16_server_offsets():
    text = "😀 bad"
    match = {
        "offset": 3,
        "length": 3,
        "message": "Ignored",
        "replacements": [],
        "rule": {"id": "RULE", "description": ""},
    }

    assert languagetool._filter_ignored([match], text, ["bad"]) == []


def test_concurrent_first_checks_start_one_server(monkeypatch, tmp_path):
    engine_dir = tmp_path / "LanguageTool-6.8"
    engine_dir.mkdir()
    (engine_dir / "languagetool-server.jar").write_bytes(b"jar")
    processes = []

    def fake_popen(*_args, **_kwargs):
        process = FakeProcess()
        processes.append(process)
        return process

    monkeypatch.setenv("LEXICON_LT_DIR", str(engine_dir))
    monkeypatch.setattr(languagetool, "_resolve_java", lambda: "java")
    monkeypatch.setattr(languagetool, "_server_port", lambda: 18001)
    monkeypatch.setattr(languagetool, "_popen_kwargs", lambda _engine: {})
    monkeypatch.setattr(languagetool, "_wait_for_server", lambda *_args: None)
    monkeypatch.setattr(languagetool.subprocess, "Popen", fake_popen)

    with ThreadPoolExecutor(max_workers=8) as executor:
        urls = list(executor.map(lambda _index: languagetool._ensure_local_server(), range(8)))

    assert len(processes) == 1
    assert urls == ["http://127.0.0.1:18001"] * 8
    languagetool.close_tool()
    assert processes[0].terminated


def test_unload_allows_a_clean_restart(monkeypatch, tmp_path):
    engine_dir = tmp_path / "LanguageTool-6.8"
    engine_dir.mkdir()
    (engine_dir / "languagetool-server.jar").write_bytes(b"jar")
    processes = []

    monkeypatch.setenv("LEXICON_LT_DIR", str(engine_dir))
    monkeypatch.setattr(languagetool, "_resolve_java", lambda: "java")
    monkeypatch.setattr(languagetool, "_server_port", lambda: 18002)
    monkeypatch.setattr(languagetool, "_popen_kwargs", lambda _engine: {})
    monkeypatch.setattr(languagetool, "_wait_for_server", lambda *_args: None)
    monkeypatch.setattr(
        languagetool.subprocess,
        "Popen",
        lambda *_args, **_kwargs: processes.append(FakeProcess()) or processes[-1],
    )

    languagetool._ensure_local_server()
    first = processes[0]
    languagetool.close_tool()
    languagetool._ensure_local_server()

    assert first.terminated
    assert len(processes) == 2


def test_readiness_failure_cleans_up_process(monkeypatch, tmp_path):
    engine_dir = tmp_path / "LanguageTool-6.8"
    engine_dir.mkdir()
    (engine_dir / "languagetool-server.jar").write_bytes(b"jar")
    process = FakeProcess()

    monkeypatch.setenv("LEXICON_LT_DIR", str(engine_dir))
    monkeypatch.setattr(languagetool, "_resolve_java", lambda: "java")
    monkeypatch.setattr(languagetool, "_server_port", lambda: 18005)
    monkeypatch.setattr(languagetool, "_popen_kwargs", lambda _engine: {})

    def fail_wait(*_args):
        raise RuntimeError("not ready")

    monkeypatch.setattr(languagetool, "_wait_for_server", fail_wait)
    monkeypatch.setattr(languagetool.subprocess, "Popen", lambda *_args, **_kwargs: process)

    with pytest.raises(RuntimeError, match="not ready"):
        languagetool._ensure_local_server()

    assert process.terminated
    assert languagetool._server_process is None
    assert languagetool._server_url is None


def test_dead_server_is_restarted_once(monkeypatch, tmp_path):
    engine_dir = tmp_path / "LanguageTool-6.8"
    engine_dir.mkdir()
    (engine_dir / "languagetool-server.jar").write_bytes(b"jar")
    processes = []
    calls = []

    monkeypatch.setenv("LEXICON_LT_DIR", str(engine_dir))
    monkeypatch.setattr(languagetool, "_resolve_java", lambda: "java")
    monkeypatch.setattr(languagetool, "_server_port", lambda: 18003)
    monkeypatch.setattr(languagetool, "_popen_kwargs", lambda _engine: {})
    monkeypatch.setattr(languagetool, "_wait_for_server", lambda *_args: None)

    def fake_popen(*_args, **_kwargs):
        process = FakeProcess()
        processes.append(process)
        return process

    def fake_post(*_args, **_kwargs):
        calls.append(True)
        if len(calls) == 1:
            processes[0].running = False
            raise requests.ConnectionError("server stopped")
        return []

    monkeypatch.setattr(languagetool.subprocess, "Popen", fake_popen)
    monkeypatch.setattr(languagetool, "_post_check", fake_post)

    assert languagetool._check_local("text", "en-US") == []
    assert len(processes) == 2
    assert len(calls) == 2


def test_close_does_not_manage_external_server(monkeypatch):
    monkeypatch.setattr(languagetool, "CHECK_URL", "http://127.0.0.1:8081/v2/check")
    monkeypatch.setattr(languagetool, "_server_process", None)
    terminated = []
    monkeypatch.setattr(
        languagetool,
        "_terminate_process",
        lambda process: terminated.append(process),
    )

    languagetool.close_tool()

    assert terminated == []


def test_owned_process_termination_does_not_spawn_taskkill(monkeypatch):
    process = FakeProcess()
    monkeypatch.setattr(
        languagetool.subprocess,
        "run",
        lambda *_args, **_kwargs: pytest.fail("taskkill must not run"),
    )

    languagetool._terminate_process(process)

    assert process.terminated
    assert not process.killed


def test_already_exited_process_needs_no_cleanup():
    process = FakeProcess()
    process.running = False

    languagetool._terminate_process(process)

    assert not process.terminated
    assert not process.killed


def test_java_command_uses_the_language_tool_http_server(tmp_path):
    command = languagetool._build_server_command(
        "java",
        tmp_path,
        18004,
    )

    assert command[:2] == ["java", "-Xms64M"]
    assert "-Xmx1024M" in command
    assert "-Xmx384M" not in command
    assert "-XX:+ExitOnOutOfMemoryError" in command
    assert "org.languagetool.server.HTTPServer" in command
    assert command[-2:] == ["--port", "18004"]


def _setup_fake_local_server(monkeypatch, tmp_path, port=18003):
    engine_dir = tmp_path / "LanguageTool-6.8"
    engine_dir.mkdir(exist_ok=True)
    (engine_dir / "languagetool-server.jar").write_bytes(b"jar")
    processes = []

    def fake_popen(*_args, **_kwargs):
        process = FakeProcess()
        processes.append(process)
        return process

    monkeypatch.setenv("LEXICON_LT_DIR", str(engine_dir))
    monkeypatch.setattr(languagetool, "_resolve_java", lambda: "java")
    monkeypatch.setattr(languagetool, "_server_port", lambda: port)
    monkeypatch.setattr(languagetool, "_popen_kwargs", lambda _engine: {})
    monkeypatch.setattr(languagetool, "_wait_for_server", lambda *_args: None)
    monkeypatch.setattr(languagetool.subprocess, "Popen", fake_popen)
    return processes


def _make_http_error(status_code):
    response = requests.Response()
    response.status_code = status_code
    return requests.HTTPError(f"HTTP {status_code}", response=response)


def test_zombie_http_500_is_terminated_and_restarted_once(monkeypatch, tmp_path):
    processes = _setup_fake_local_server(monkeypatch, tmp_path)
    calls = []

    def fake_post(*_args, **_kwargs):
        calls.append(True)
        if len(calls) == 1:
            raise _make_http_error(500)
        return []

    monkeypatch.setattr(languagetool, "_post_check", fake_post)

    assert languagetool._check_local("text", "de-DE") == []
    assert len(processes) == 2
    assert processes[0].terminated
    assert not processes[1].terminated
    assert len(calls) == 2


def test_zombie_connection_error_is_terminated_and_restarted_once(monkeypatch, tmp_path):
    processes = _setup_fake_local_server(monkeypatch, tmp_path)
    calls = []

    def fake_post(*_args, **_kwargs):
        calls.append(True)
        if len(calls) == 1:
            raise requests.ConnectionError(RemoteDisconnected("closed"))
        return []

    monkeypatch.setattr(languagetool, "_post_check", fake_post)

    assert languagetool._check_local("text", "de-DE") == []
    assert len(processes) == 2
    assert processes[0].terminated
    assert not processes[1].terminated
    assert len(calls) == 2


def test_zombie_chunked_encoding_error_is_terminated_and_restarted_once(
    monkeypatch, tmp_path
):
    processes = _setup_fake_local_server(monkeypatch, tmp_path)
    calls = []

    def fake_post(*_args, **_kwargs):
        calls.append(True)
        if len(calls) == 1:
            raise requests.exceptions.ChunkedEncodingError("truncated")
        return []

    monkeypatch.setattr(languagetool, "_post_check", fake_post)

    assert languagetool._check_local("text", "de-DE") == []
    assert len(processes) == 2
    assert processes[0].terminated
    assert not processes[1].terminated
    assert len(calls) == 2


def test_timeout_restarts_when_health_probe_fails(monkeypatch, tmp_path):
    processes = _setup_fake_local_server(monkeypatch, tmp_path)
    calls = []
    probe_kwargs = []

    def fake_post(*_args, **_kwargs):
        calls.append(True)
        if len(calls) == 1:
            raise requests.Timeout("timed out")
        return []

    def fake_get(_url, **kwargs):
        probe_kwargs.append(kwargs)
        raise requests.ConnectionError("unresponsive")

    monkeypatch.setattr(languagetool, "_post_check", fake_post)
    monkeypatch.setattr(languagetool.requests, "get", fake_get)

    assert languagetool._check_local("text", "de-DE") == []
    assert len(processes) == 2
    assert processes[0].terminated
    assert not processes[1].terminated
    assert len(calls) == 2
    assert probe_kwargs[0]["allow_redirects"] is False
    assert probe_kwargs[0]["timeout"] == languagetool.HEALTH_PROBE_TIMEOUT


def test_timeout_does_not_restart_when_health_probe_succeeds(monkeypatch, tmp_path):
    processes = _setup_fake_local_server(monkeypatch, tmp_path)
    probe_kwargs = []

    class OkResponse:
        status_code = 200

    def fake_post(*_args, **_kwargs):
        raise requests.Timeout("slow doc")

    def fake_get(_url, **kwargs):
        probe_kwargs.append(kwargs)
        return OkResponse()

    monkeypatch.setattr(languagetool, "_post_check", fake_post)
    monkeypatch.setattr(languagetool.requests, "get", fake_get)

    with pytest.raises(requests.Timeout, match="slow doc"):
        languagetool._check_local("text", "en-US")

    assert len(processes) == 1
    assert not processes[0].terminated
    assert probe_kwargs[0]["allow_redirects"] is False
    assert probe_kwargs[0]["timeout"] == languagetool.HEALTH_PROBE_TIMEOUT


@pytest.mark.parametrize("status_code", [400, 413])
def test_client_http_4xx_does_not_restart_server(monkeypatch, tmp_path, status_code):
    processes = _setup_fake_local_server(monkeypatch, tmp_path)
    calls = []

    def fake_post(*_args, **_kwargs):
        calls.append(True)
        raise _make_http_error(status_code)

    monkeypatch.setattr(languagetool, "_post_check", fake_post)

    with pytest.raises(requests.HTTPError):
        languagetool._check_local("text", "en-US")

    assert len(processes) == 1
    assert not processes[0].terminated
    assert len(calls) == 1


def test_http_error_without_response_does_not_restart_server(monkeypatch, tmp_path):
    processes = _setup_fake_local_server(monkeypatch, tmp_path)
    calls = []

    def fake_post(*_args, **_kwargs):
        calls.append(True)
        raise requests.HTTPError("ambiguous")

    monkeypatch.setattr(languagetool, "_post_check", fake_post)

    with pytest.raises(requests.HTTPError, match="ambiguous"):
        languagetool._check_local("text", "en-US")

    assert len(processes) == 1
    assert not processes[0].terminated
    assert len(calls) == 1


def test_http_error_with_none_status_code_does_not_restart_server(monkeypatch, tmp_path):
    processes = _setup_fake_local_server(monkeypatch, tmp_path)

    def fake_post(*_args, **_kwargs):
        raise requests.HTTPError("missing status", response=requests.Response())

    monkeypatch.setattr(languagetool, "_post_check", fake_post)

    with pytest.raises(requests.HTTPError, match="missing status"):
        languagetool._check_local("text", "en-US")

    assert len(processes) == 1
    assert not processes[0].terminated


def test_close_during_initial_check_does_not_respawn_server(monkeypatch, tmp_path):
    processes = _setup_fake_local_server(monkeypatch, tmp_path)
    probe_calls = []

    def fake_post(*_args, **_kwargs):
        languagetool.close_tool()
        raise requests.ConnectionError("closed during check")

    def fake_get(*_args, **_kwargs):
        probe_calls.append(True)
        raise AssertionError("health probe must not run after close_tool")

    monkeypatch.setattr(languagetool, "_post_check", fake_post)
    monkeypatch.setattr(languagetool.requests, "get", fake_get)

    with pytest.raises(requests.ConnectionError, match="closed during check"):
        languagetool._check_local("text", "de-DE")

    assert len(processes) == 1
    assert processes[0].terminated
    assert probe_calls == []
    assert languagetool._server_process is None


def test_close_during_timeout_health_probe_does_not_respawn_server(
    monkeypatch, tmp_path
):
    processes = _setup_fake_local_server(monkeypatch, tmp_path)
    calls = []

    def fake_post(*_args, **_kwargs):
        calls.append(True)
        raise requests.Timeout("timed out")

    def fake_get(*_args, **_kwargs):
        languagetool.close_tool()
        raise requests.ConnectionError("closed during probe")

    monkeypatch.setattr(languagetool, "_post_check", fake_post)
    monkeypatch.setattr(languagetool.requests, "get", fake_get)

    with pytest.raises(requests.Timeout, match="timed out"):
        languagetool._check_local("text", "de-DE")

    assert len(processes) == 1
    assert processes[0].terminated
    assert len(calls) == 1
    assert languagetool._server_process is None


def test_dead_server_restarts_even_during_cooldown(monkeypatch, tmp_path):
    processes = _setup_fake_local_server(monkeypatch, tmp_path)
    calls = []

    def fake_post(*_args, **_kwargs):
        calls.append(True)
        if len(calls) == 1:
            processes[0].running = False
            raise requests.ConnectionError("crashed")
        return []

    monkeypatch.setattr(languagetool, "_post_check", fake_post)
    monkeypatch.setattr(languagetool, "_restart_blocked_until", time.monotonic() + 60.0)

    assert languagetool._check_local("text", "de-DE") == []
    assert len(processes) == 2
    assert len(calls) == 2
    assert languagetool._restart_blocked_until == 0.0


def test_persistent_connection_error_stops_after_one_retry_and_cleans_up(
    monkeypatch, tmp_path
):
    processes = _setup_fake_local_server(monkeypatch, tmp_path)
    calls = []

    def fake_post(*_args, **_kwargs):
        calls.append(True)
        raise requests.ConnectionError("reset by peer")

    monkeypatch.setattr(languagetool, "_post_check", fake_post)

    with pytest.raises(requests.ConnectionError, match="reset by peer"):
        languagetool._check_local("text", "de-DE")

    assert len(processes) == 2
    assert len(calls) == 2
    assert processes[0].terminated
    assert processes[1].terminated
    assert languagetool._server_process is None
    assert languagetool._server_url is None
    assert languagetool._warm is False


def test_persistent_http_500_respects_cooldown_when_server_is_healthy(
    monkeypatch, tmp_path
):
    processes = _setup_fake_local_server(monkeypatch, tmp_path)
    calls = []

    class OkResponse:
        status_code = 200

    def fake_post(*_args, **_kwargs):
        calls.append(True)
        raise _make_http_error(500)

    monkeypatch.setattr(languagetool, "_post_check", fake_post)
    monkeypatch.setattr(languagetool.requests, "get", lambda *_a, **_k: OkResponse())

    with pytest.raises(requests.HTTPError):
        languagetool._check_local("text", "de-DE")

    assert len(processes) == 2
    assert processes[0].terminated
    assert not processes[1].terminated

    with pytest.raises(requests.HTTPError):
        languagetool._check_local("text", "de-DE")

    assert len(processes) == 2
    assert not processes[1].terminated
    assert len(calls) == 3


def test_persistent_http_500_terminates_retry_process_when_health_probe_fails(
    monkeypatch, tmp_path
):
    processes = _setup_fake_local_server(monkeypatch, tmp_path)

    def fake_post(*_args, **_kwargs):
        raise _make_http_error(500)

    def fake_get(*_args, **_kwargs):
        raise requests.ConnectionError("dead")

    monkeypatch.setattr(languagetool, "_post_check", fake_post)
    monkeypatch.setattr(languagetool.requests, "get", fake_get)

    with pytest.raises(requests.HTTPError):
        languagetool._check_local("text", "de-DE")

    assert len(processes) == 2
    assert processes[0].terminated
    assert processes[1].terminated
    assert languagetool._server_process is None
    assert languagetool._server_url is None
    assert languagetool._warm is False


def test_cooldown_clears_after_successful_check(monkeypatch, tmp_path):
    processes = _setup_fake_local_server(monkeypatch, tmp_path)
    calls = []

    class OkResponse:
        status_code = 200

    def fake_post(*_args, **_kwargs):
        calls.append(True)
        if len(calls) in (1, 2, 4):
            raise _make_http_error(500)
        return []

    monkeypatch.setattr(languagetool, "_post_check", fake_post)
    monkeypatch.setattr(languagetool.requests, "get", lambda *_a, **_k: OkResponse())

    with pytest.raises(requests.HTTPError):
        languagetool._check_local("bad", "de-DE")
    assert languagetool._restart_blocked_until > 0.0

    assert languagetool._check_local("good", "en-US") == []
    assert languagetool._restart_blocked_until == 0.0

    assert languagetool._check_local("recover", "de-DE") == []
    assert len(processes) == 3
    assert processes[1].terminated


def test_concurrent_failures_restart_zombie_only_once(monkeypatch, tmp_path):
    processes = _setup_fake_local_server(monkeypatch, tmp_path)
    barrier = threading.Barrier(2)
    lock = threading.Lock()
    first_wave = {"count": 0}

    def fake_post(*_args, **_kwargs):
        with lock:
            if first_wave["count"] < 2:
                first_wave["count"] += 1
                should_fail = True
            else:
                should_fail = False
        if should_fail:
            barrier.wait(timeout=5)
            raise requests.ConnectionError("reset")
        return []

    monkeypatch.setattr(languagetool, "_post_check", fake_post)

    with ThreadPoolExecutor(max_workers=2) as executor:
        results = list(executor.map(lambda _: languagetool._check_local("t", "de-DE"), range(2)))

    assert results == [[], []]
    assert len(processes) == 2
    assert processes[0].terminated
    assert not processes[1].terminated


def test_retry_failure_skips_health_probe_when_server_was_closed(monkeypatch, tmp_path):
    processes = _setup_fake_local_server(monkeypatch, tmp_path)
    calls = []
    probe_calls = []

    def fake_post(*_args, **_kwargs):
        calls.append(True)
        if len(calls) == 1:
            raise requests.ConnectionError("reset")
        languagetool.close_tool()
        raise _make_http_error(500)

    def fake_get(*_args, **_kwargs):
        probe_calls.append(True)
        raise AssertionError("health probe must not run after close_tool")

    monkeypatch.setattr(languagetool, "_post_check", fake_post)
    monkeypatch.setattr(languagetool.requests, "get", fake_get)

    with pytest.raises(requests.HTTPError):
        languagetool._check_local("text", "de-DE")

    assert probe_calls == []
    assert languagetool._restart_blocked_until == 0.0
    assert len(processes) == 2
    assert processes[0].terminated
    assert processes[1].terminated


def test_remote_server_is_not_restarted_on_error(monkeypatch):
    monkeypatch.setattr(languagetool, "CHECK_URL", "http://127.0.0.1:8081/v2/check")
    popen_calls = []
    monkeypatch.setattr(
        languagetool.subprocess,
        "Popen",
        lambda *_a, **_k: popen_calls.append(True),
    )

    def fail_post(*_args, **_kwargs):
        raise requests.ConnectionError("remote down")

    monkeypatch.setattr(languagetool, "_post_check", fail_post)

    with pytest.raises(requests.ConnectionError, match="remote down"):
        languagetool.check_text("text", "en-US")

    assert popen_calls == []


def test_terminate_process_ignores_oserror_on_kill_race():
    class RacyProcess(FakeProcess):
        def wait(self, timeout=None):
            if not self.killed:
                raise subprocess.TimeoutExpired(cmd="java", timeout=timeout)
            return 0

        def kill(self):
            raise ProcessLookupError("already exited")

    process = RacyProcess()
    languagetool._terminate_process(process)
    assert process.terminated


def test_engine_directory_discovers_nested_language_tool_folder(
    monkeypatch, tmp_path
):
    engine_dir = tmp_path / "lt" / "LanguageTool-6.8"
    engine_dir.mkdir(parents=True)
    (engine_dir / "languagetool-server.jar").write_bytes(b"jar")
    monkeypatch.setenv("LEXICON_LT_DIR", str(engine_dir.parent))

    assert languagetool._language_tool_dir() == engine_dir


def test_missing_engine_error_includes_source_setup_command(monkeypatch, tmp_path):
    backend_dir = tmp_path / "backend"
    backend_dir.mkdir()
    monkeypatch.setattr(
        languagetool,
        "__file__",
        str(backend_dir / "languagetool.py"),
    )
    monkeypatch.setenv("LEXICON_LT_DIR", str(tmp_path / "missing"))

    with pytest.raises(RuntimeError, match="install_languagetool.py"):
        languagetool._language_tool_dir()
