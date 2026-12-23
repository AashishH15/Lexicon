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
    """Point the token file at a temporary directory for each test."""
    import auth

    token_path = tmp_path / "auth_token"
    with patch.object(auth, "get_auth_token_path", return_value=token_path):
        yield
