"""HTTP handlers must not send exception text to the client."""

import json
import sys
from pathlib import Path
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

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
