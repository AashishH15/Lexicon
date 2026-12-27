"""Shared test fixtures for the backend test suite.

The fixture keeps tests from reading or deleting the real user token file.
"""

import sys
from pathlib import Path
from unittest.mock import patch

import pytest

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))


@pytest.fixture(autouse=True)
def isolate_auth_token_path(tmp_path):
    """Point auth and pairing files at a temporary directory for each test."""
    import auth

    token_path = tmp_path / "auth_token"
    pairing_path = tmp_path / "extension_pairing.json"
    with (
        patch.object(auth, "get_auth_token_path", return_value=token_path),
        patch.object(auth, "get_extension_pairing_path", return_value=pairing_path),
    ):
        yield


@pytest.fixture(autouse=True)
def isolate_gpu_backend_prefs(tmp_path, monkeypatch):
    """Point GPU backend preferences at a temporary directory for each test."""
    import gpu_manager

    monkeypatch.setenv("LEXICON_BACKENDS_DIR", str(tmp_path / "backends"))
    monkeypatch.setattr(gpu_manager, "_PREFERRED_BACKEND", None)
    yield
