"""Authentication tests for local loopback API.

These tests verify bearer token generation, validation, and endpoint security.
"""

import hashlib
import json
import os
import re
import subprocess
import sys
import threading
import types
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import auth  # noqa: E402
import main  # noqa: E402
from main import app  # noqa: E402

CHROME_EXTENSION_ORIGIN = "chrome-extension://mpobgieneiepladgdcdmjneggffjaoai"
FIREFOX_EXTENSION_ORIGIN = "moz-extension://9a08d798-af1b-4572-95ab-9d6866517ade"


def desktop_headers():
    """Return the bearer header for the active desktop token."""
    return {"Authorization": f"Bearer {app.state.auth_token}"}


def create_pairing_code(client):
    """Ask the desktop API for a new one-time pairing code."""
    response = client.post("/extension/pairing-code", headers=desktop_headers())
    assert response.status_code == 200, response.text
    return response.json()["code"]


def wrong_pairing_code(code):
    """Return a valid shape code that differs from the real code."""
    raw = auth.normalize_pairing_code(code)
    first = "A" if raw[0] != "A" else "B"
    return f"{first}{raw[1:4]}-{raw[4:]}"


@pytest.fixture
def client():
    """Run the app lifespan so requests use the lifespan auth token."""
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture
def extension_headers(client):
    """Handshake as the pinned extension and return its bearer header."""
    response = client.post(
        "/auth/handshake",
        headers={"Origin": CHROME_EXTENSION_ORIGIN},
    )
    token = response.json()["token"]
    assert token == app.state.extension_auth_token
    assert token != app.state.auth_token
    return {"Authorization": f"Bearer {token}"}


def test_generate_token_format():
    """The generated token must be a 64-character hexadecimal string."""
    token = auth.generate_token()
    assert isinstance(token, str)
    assert len(token) == 64
    int(token, 16)


def test_generate_extension_token_format():
    """Extension tokens must use the same random 64-character hex shape."""
    first = auth.generate_extension_token()
    second = auth.generate_extension_token()
    assert isinstance(first, str)
    assert len(first) == 64
    int(first, 16)
    assert first != second
    assert first != auth.generate_token()


def test_validate_token_constant_time():
    """Validation must succeed for matching tokens and fail otherwise."""
    token = auth.generate_token()
    assert auth.validate_token(token, token) is True
    assert auth.validate_token("wrong-token", token) is False
    assert auth.validate_token(None, token) is False
    assert auth.validate_token("", token) is False


def test_auth_token_file_lifecycle(tmp_path):
    """The daemon writes the token file on start and deletes it on exit."""
    token_file = tmp_path / "auth_token"
    token = auth.generate_token()

    with patch.object(auth, "get_auth_token_path", return_value=token_file):
        auth.save_auth_token_file(token)
        assert token_file.is_file()
        assert token_file.read_text(encoding="utf-8").strip() == token

        auth.cleanup_auth_token_file()
        assert not token_file.exists()


def test_importing_main_does_not_create_auth_token(tmp_path):
    """Module import must not create a token. Lifespan startup creates it."""
    token_path = tmp_path / "auth_token"
    pairing_path = tmp_path / "extension_pairing.json"
    script = (
        "import sys\n"
        "from pathlib import Path\n"
        f"sys.path.insert(0, {str(BACKEND_DIR)!r})\n"
        "import auth\n"
        f"auth.get_auth_token_path = lambda: Path({str(token_path)!r})\n"
        f"auth.get_extension_pairing_path = lambda: Path({str(pairing_path)!r})\n"
        "import main\n"
        f"assert not Path({str(token_path)!r}).exists()\n"
        f"assert not Path({str(pairing_path)!r}).exists()\n"
        "assert not getattr(main.app.state, 'auth_token', None)\n"
        "assert not getattr(main.app.state, 'extension_auth_token', None)\n"
        "assert not getattr(main.app.state, 'paired_extension_token_hash', None)\n"
    )
    result = subprocess.run(
        [sys.executable, "-c", script],
        cwd=str(BACKEND_DIR),
        capture_output=True,
        text=True,
        check=False,
    )
    assert result.returncode == 0, result.stderr


def test_lifespan_creates_token_once_for_requests():
    """Lifespan creates one desktop token and one extension token."""
    desktop_calls = []
    extension_calls = []
    original_desktop = auth.get_or_create_token
    original_extension = auth.generate_extension_token

    def counting_desktop():
        desktop_calls.append(1)
        return original_desktop()

    def counting_extension():
        extension_calls.append(1)
        return original_extension()

    with (
        patch.object(auth, "get_or_create_token", side_effect=counting_desktop),
        patch.object(auth, "generate_extension_token", side_effect=counting_extension),
    ):
        with TestClient(app) as client:
            token = app.state.auth_token
            extension_token = app.state.extension_auth_token
            assert len(extension_token) == 64
            assert extension_token != token
            token_file = auth.get_auth_token_path()
            assert token_file.read_text(encoding="utf-8") == token
            handshake = client.post(
                "/auth/handshake",
                headers={"Origin": CHROME_EXTENSION_ORIGIN},
            )
            assert handshake.status_code == 200
            assert handshake.json()["token"] == extension_token
            assert handshake.json()["token"] != token
            dictionary = client.get(
                "/dictionary",
                headers={"Authorization": f"Bearer {extension_token}"},
            )
            assert dictionary.status_code == 200
            desktop_dictionary = client.get(
                "/dictionary",
                headers={"Authorization": f"Bearer {token}"},
            )
            assert desktop_dictionary.status_code == 200

    assert len(desktop_calls) == 1
    assert len(extension_calls) == 1
    assert not token_file.exists()


def test_requests_without_lifespan_do_not_create_token():
    """A request must not replace the missing lifespan tokens."""
    saved = {}
    for attr in (
        "auth_token",
        "extension_auth_token",
        "paired_extension_token_hash",
    ):
        if hasattr(app.state, attr):
            saved[attr] = getattr(app.state, attr)
            delattr(app.state, attr)
    try:
        client = TestClient(app)
        handshake = client.post(
            "/auth/handshake",
            headers={"Origin": CHROME_EXTENSION_ORIGIN},
        )
        assert handshake.status_code == 503
        assert handshake.json()["error"] == "auth_unavailable"

        protected = client.get(
            "/dictionary",
            headers={"Authorization": f"Bearer {auth.generate_token()}"},
        )
        assert protected.status_code == 401
        assert not auth.get_auth_token_path().exists()
    finally:
        for attr in (
            "auth_token",
            "extension_auth_token",
            "paired_extension_token_hash",
        ):
            if attr in saved:
                setattr(app.state, attr, saved[attr])
            elif hasattr(app.state, attr):
                delattr(app.state, attr)


def test_extension_handshake_does_not_fall_back_to_desktop_token(client):
    """The extension handshake must fail closed when its token is missing."""
    original = app.state.extension_auth_token
    delattr(app.state, "extension_auth_token")
    try:
        response = client.post(
            "/auth/handshake",
            headers={"Origin": CHROME_EXTENSION_ORIGIN},
        )
        assert response.status_code == 503
        assert response.json() == {"error": "auth_unavailable"}
    finally:
        app.state.extension_auth_token = original


def test_restarted_session_uses_injected_token_and_rejects_old_token(monkeypatch):
    """A new session must rotate both tokens and reject old tokens."""
    stale_token = auth.generate_token()
    fresh_token = auth.generate_token()
    monkeypatch.setenv("LEXICON_AUTH_TOKEN", stale_token)
    with TestClient(app):
        assert app.state.auth_token == stale_token
        stale_extension_token = app.state.extension_auth_token
        assert stale_extension_token != stale_token

    monkeypatch.setenv("LEXICON_AUTH_TOKEN", fresh_token)
    with TestClient(app) as client:
        assert app.state.extension_auth_token != stale_extension_token
        old_token_response = client.get(
            "/dictionary",
            headers={"Authorization": f"Bearer {stale_token}"},
        )
        assert old_token_response.status_code == 401
        old_extension_response = client.get(
            "/dictionary",
            headers={"Authorization": f"Bearer {stale_extension_token}"},
        )
        assert old_extension_response.status_code == 401
        new_token_response = client.get(
            "/dictionary",
            headers={"Authorization": f"Bearer {fresh_token}"},
        )
        assert new_token_response.status_code == 200
        handshake = client.post(
            "/auth/handshake",
            headers={"Origin": CHROME_EXTENSION_ORIGIN},
        )
        assert handshake.status_code == 200
        assert handshake.json()["token"] == app.state.extension_auth_token
        extension_response = client.get(
            "/dictionary",
            headers={
                "Authorization": f"Bearer {handshake.json()['token']}"
            },
        )
        assert extension_response.status_code == 200


def test_save_auth_token_file_applies_windows_dacl_on_nt(tmp_path, monkeypatch):
    """The Windows save path must apply the user-only DACL before replacing."""
    token_file = tmp_path / "auth_token"
    calls = []
    monkeypatch.setattr(auth, "get_auth_token_path", lambda: token_file)
    monkeypatch.setattr(
        auth,
        "os",
        types.SimpleNamespace(
            name="nt",
            close=os.close,
            fsync=os.fsync,
            replace=os.replace,
        ),
    )
    monkeypatch.setattr(
        auth,
        "_apply_current_user_only_dacl",
        lambda path: calls.append(Path(path)),
        raising=False,
    )

    auth.save_auth_token_file("secret-token")

    assert len(calls) == 1
    assert calls[0].parent == tmp_path
    assert calls[0] != token_file
    assert not calls[0].exists()
    assert token_file.read_text(encoding="utf-8") == "secret-token"


def test_save_auth_token_file_does_not_write_token_when_dacl_fails(
    tmp_path, monkeypatch
):
    """A failed DACL update must preserve the old file and remove the temp file."""
    token_file = tmp_path / "auth_token"
    monkeypatch.setattr(auth, "get_auth_token_path", lambda: token_file)
    monkeypatch.setattr(
        auth,
        "os",
        types.SimpleNamespace(
            name="nt",
            close=os.close,
            fsync=os.fsync,
            replace=os.replace,
        ),
    )

    def fail_dacl(path):
        raise OSError("dacl update failed")

    monkeypatch.setattr(
        auth, "_apply_current_user_only_dacl", fail_dacl, raising=False
    )
    token_file.write_text("old-token", encoding="utf-8")

    with pytest.raises(OSError, match="dacl update failed"):
        auth.save_auth_token_file("secret-token")

    assert token_file.read_text(encoding="utf-8") == "old-token"
    assert list(tmp_path.glob("*.tmp")) == []


def test_unix_write_repairs_existing_file_mode_with_fchmod(tmp_path, monkeypatch):
    """Unix writes must chmod an existing token file back to 0o600."""
    path = tmp_path / "auth_token"
    calls = []

    def fake_os_open(file_name, flags, mode=0o777):
        calls.append(("open", file_name, flags, mode))
        return 7

    def fake_fchmod(fd, mode):
        calls.append(("fchmod", fd, mode))

    class FakeHandle:
        def __enter__(self):
            return self

        def __exit__(self, exc_type, exc, tb):
            return False

        def write(self, content):
            calls.append(("write", content))

    monkeypatch.setattr(auth.os, "name", "posix")
    monkeypatch.setattr(auth.os, "open", fake_os_open)
    monkeypatch.setattr(auth.os, "fchmod", fake_fchmod, raising=False)

    real_open = open

    def fake_builtin_open(file, mode="r", encoding=None):
        if file == 7:
            return FakeHandle()
        return real_open(file, mode, encoding=encoding)

    monkeypatch.setattr("builtins.open", fake_builtin_open)

    auth._write_restricted_text(path, "secret-token")

    open_index = next(i for i, call in enumerate(calls) if call[0] == "open")
    fchmod_index = next(i for i, call in enumerate(calls) if call[0] == "fchmod")
    assert calls[open_index][3] == 0o600
    assert calls[fchmod_index] == ("fchmod", 7, 0o600)
    assert fchmod_index > open_index
    assert ("write", "secret-token") in calls


@pytest.mark.skipif(os.name == "nt", reason="Unix file mode check")
def test_unix_token_and_pairing_files_repair_loose_mode(tmp_path):
    """An existing Unix token or pairing file must return to mode 0o600."""
    token_file = tmp_path / "auth_token"
    pairing_file = tmp_path / "extension_pairing.json"
    token_file.write_text("old-token", encoding="utf-8")
    pairing_file.write_text("{}", encoding="utf-8")
    token_file.chmod(0o644)
    pairing_file.chmod(0o644)

    with patch.object(auth, "get_auth_token_path", return_value=token_file):
        auth.save_auth_token_file("secret-token")
    with patch.object(auth, "get_extension_pairing_path", return_value=pairing_file):
        auth.save_paired_extension_token("pairing-token")

    assert token_file.read_text(encoding="utf-8") == "secret-token"
    assert (token_file.stat().st_mode & 0o777) == 0o600
    assert (pairing_file.stat().st_mode & 0o777) == 0o600


def _windows_dacl_sddl(path: Path) -> str:
    import ctypes
    from ctypes import wintypes

    advapi32 = ctypes.WinDLL("advapi32", use_last_error=True)
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.LocalFree.argtypes = [ctypes.c_void_p]
    kernel32.LocalFree.restype = ctypes.c_void_p
    advapi32.GetNamedSecurityInfoW.argtypes = [
        wintypes.LPCWSTR,
        ctypes.c_int,
        wintypes.DWORD,
        ctypes.POINTER(ctypes.c_void_p),
        ctypes.POINTER(ctypes.c_void_p),
        ctypes.POINTER(ctypes.c_void_p),
        ctypes.POINTER(ctypes.c_void_p),
        ctypes.POINTER(ctypes.c_void_p),
    ]
    advapi32.GetNamedSecurityInfoW.restype = wintypes.DWORD
    advapi32.ConvertSecurityDescriptorToStringSecurityDescriptorW.argtypes = [
        ctypes.c_void_p,
        wintypes.DWORD,
        wintypes.DWORD,
        ctypes.POINTER(wintypes.LPWSTR),
        ctypes.POINTER(wintypes.DWORD),
    ]
    advapi32.ConvertSecurityDescriptorToStringSecurityDescriptorW.restype = wintypes.BOOL

    security_descriptor = ctypes.c_void_p()
    dacl = ctypes.c_void_p()
    error = advapi32.GetNamedSecurityInfoW(
        str(path),
        1,
        0x00000004,
        None,
        None,
        ctypes.byref(dacl),
        None,
        ctypes.byref(security_descriptor),
    )
    if error != 0:
        raise OSError(error, "GetNamedSecurityInfoW failed")
    try:
        text = wintypes.LPWSTR()
        length = wintypes.DWORD()
        if not advapi32.ConvertSecurityDescriptorToStringSecurityDescriptorW(
            security_descriptor,
            1,
            0x00000004,
            ctypes.byref(text),
            ctypes.byref(length),
        ):
            raise ctypes.WinError(ctypes.get_last_error())
        try:
            return text.value or ""
        finally:
            kernel32.LocalFree(ctypes.cast(text, ctypes.c_void_p))
    finally:
        kernel32.LocalFree(security_descriptor)


def _current_user_sid_string() -> str:
    import ctypes
    from ctypes import wintypes

    advapi32 = ctypes.WinDLL("advapi32", use_last_error=True)
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.GetCurrentProcess.restype = wintypes.HANDLE
    kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
    kernel32.CloseHandle.restype = wintypes.BOOL
    kernel32.LocalFree.argtypes = [ctypes.c_void_p]
    kernel32.LocalFree.restype = ctypes.c_void_p
    advapi32.OpenProcessToken.argtypes = [
        wintypes.HANDLE,
        wintypes.DWORD,
        ctypes.POINTER(wintypes.HANDLE),
    ]
    advapi32.OpenProcessToken.restype = wintypes.BOOL
    advapi32.GetTokenInformation.argtypes = [
        wintypes.HANDLE,
        ctypes.c_int,
        ctypes.c_void_p,
        wintypes.DWORD,
        ctypes.POINTER(wintypes.DWORD),
    ]
    advapi32.GetTokenInformation.restype = wintypes.BOOL
    advapi32.ConvertSidToStringSidW.argtypes = [
        ctypes.c_void_p,
        ctypes.POINTER(wintypes.LPWSTR),
    ]
    advapi32.ConvertSidToStringSidW.restype = wintypes.BOOL

    class SID_AND_ATTRIBUTES(ctypes.Structure):
        _fields_ = [("Sid", ctypes.c_void_p), ("Attributes", wintypes.DWORD)]

    class TOKEN_USER(ctypes.Structure):
        _fields_ = [("User", SID_AND_ATTRIBUTES)]

    token = wintypes.HANDLE()
    if not advapi32.OpenProcessToken(
        kernel32.GetCurrentProcess(), 0x0008, ctypes.byref(token)
    ):
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        needed = wintypes.DWORD(0)
        advapi32.GetTokenInformation(token, 1, None, 0, ctypes.byref(needed))
        buffer = ctypes.create_string_buffer(needed.value)
        if not advapi32.GetTokenInformation(
            token, 1, buffer, needed.value, ctypes.byref(needed)
        ):
            raise ctypes.WinError(ctypes.get_last_error())
        token_user = ctypes.cast(buffer, ctypes.POINTER(TOKEN_USER)).contents
        sid_text = wintypes.LPWSTR()
        if not advapi32.ConvertSidToStringSidW(
            ctypes.c_void_p(token_user.User.Sid), ctypes.byref(sid_text)
        ):
            raise ctypes.WinError(ctypes.get_last_error())
        try:
            return sid_text.value or ""
        finally:
            kernel32.LocalFree(ctypes.cast(sid_text, ctypes.c_void_p))
    finally:
        kernel32.CloseHandle(token)


@pytest.mark.skipif(os.name != "nt", reason="Windows DACL check")
def test_saved_auth_token_dacl_grants_current_user_only(tmp_path):
    """The saved token file must have one explicit ACE for the current user."""
    token_file = tmp_path / "auth_token"
    with patch.object(auth, "get_auth_token_path", return_value=token_file):
        auth.save_auth_token_file("secret-token")

    assert token_file.read_text(encoding="utf-8") == "secret-token"
    sddl = _windows_dacl_sddl(token_file)
    ace_list = re.findall(r"\([^)]*\)", sddl)
    assert sddl.startswith("D:P"), sddl
    assert len(ace_list) == 1, sddl
    ace_fields = ace_list[0].strip("()").split(";")
    assert ace_fields[0] == "A", sddl
    assert ace_fields[1] == "", sddl
    assert ace_fields[2] == "FA", sddl
    assert _current_user_sid_string() in ace_fields[-1]


def test_protected_endpoint_rejects_missing_token(client):
    """Protected endpoints must reject requests without a bearer token."""
    response = client.post("/grammar/check", json={"text": "Hello"})
    assert response.status_code == 401
    assert response.json()["error"] == "unauthorized"


def test_protected_endpoint_rejects_invalid_token(client):
    """Protected endpoints must reject requests with an incorrect token."""
    response = client.post(
        "/grammar/check",
        headers={"Authorization": "Bearer invalid-token"},
        json={"text": "Hello"},
    )
    assert response.status_code == 401
    assert response.json()["error"] == "unauthorized"


def test_protected_endpoint_rejects_malformed_authorization_headers(client):
    """Malformed bearer headers must not reach protected endpoints."""
    handshake = client.post(
        "/auth/handshake",
        headers={"Origin": CHROME_EXTENSION_ORIGIN},
    )
    token = handshake.json()["token"]
    malformed_headers = (
        "Bearer",
        "Bearer ",
        "Basic " + token,
        f"Bearer {token} extra",
    )
    for header in malformed_headers:
        response = client.get("/dictionary", headers={"Authorization": header})
        assert response.status_code == 401, header


def test_public_probes_allow_unauthenticated_requests(client):
    """Public health probes must stay accessible without authentication."""
    health_resp = client.get("/health")
    assert health_resp.status_code == 200
    assert health_resp.json() == {"status": "ok"}

    ping_resp = client.get("/extension/ping")
    assert ping_resp.status_code == 200
    assert ping_resp.json() == {"ok": True, "app": "lexicon"}


def test_handshake_rejects_disallowed_origin(client):
    """Handshake must return 403 for untrusted web origins."""
    response = client.post(
        "/auth/handshake",
        headers={"Origin": "https://malicious-website.com"},
    )
    assert response.status_code == 403
    assert response.json()["error"] == "forbidden"


@pytest.mark.parametrize(
    "origin",
    [
        None,
        "chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        "moz-extension://not-a-valid-uuid",
        "moz-extension://zzzzzzzz-zzzz-zzzz-zzzz-zzzzzzzzzzzz",
        "moz-extension://00000000-0000-0000-0000-000000000000",
    ],
)
def test_handshake_rejects_untrusted_or_missing_origins(client, origin):
    """Handshake rejects missing origins and all Firefox moz-extension origins."""
    headers = {} if origin is None else {"Origin": origin}
    response = client.post("/auth/handshake", headers=headers)
    assert response.status_code == 403
    assert response.json()["error"] == "forbidden"
    assert "token" not in response.json()


@pytest.mark.parametrize(
    "origin",
    [
        "http://localhost",
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:8000",
        "http://127.0.0.1:8000",
        "http://localhost:18000",
        "http://127.0.0.1:18000",
        "http://localhost:5199",
        "tauri://localhost",
        "http://tauri.localhost",
        "https://tauri.localhost",
    ],
)
def test_packaged_handshake_rejects_local_and_tauri_origins(
    client, monkeypatch, origin
):
    """Packaged builds must not return a token to local or Tauri origins."""
    monkeypatch.delenv("LEXICON_DEV_ORIGINS", raising=False)
    monkeypatch.delenv("LEXICON_EXTENSION_ORIGINS", raising=False)
    response = client.post("/auth/handshake", headers={"Origin": origin})
    assert response.status_code == 403
    assert response.json()["error"] == "forbidden"
    assert "token" not in response.json()


@pytest.mark.parametrize("value", ["", "0", "false", "yes"])
def test_handshake_requires_exact_dev_flag_value(client, monkeypatch, value):
    """Only LEXICON_DEV_ORIGINS=1 enables local development origins."""
    if value:
        monkeypatch.setenv("LEXICON_DEV_ORIGINS", value)
    else:
        monkeypatch.delenv("LEXICON_DEV_ORIGINS", raising=False)
    response = client.post(
        "/auth/handshake", headers={"Origin": "http://localhost:5173"}
    )
    assert response.status_code == 403
    assert "token" not in response.json()


@pytest.mark.parametrize(
    "origin",
    [
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost",
        "http://localhost:8000",
        "http://127.0.0.1:18000",
        "http://localhost:5199",
    ],
)
def test_dev_flag_handshake_accepts_local_vite_origins(client, monkeypatch, origin):
    """Dev-flag mode must support local Vite development origins."""
    monkeypatch.setenv("LEXICON_DEV_ORIGINS", "1")
    response = client.post("/auth/handshake", headers={"Origin": origin})
    assert response.status_code == 200
    data = response.json()
    assert data["ok"] is True
    assert data["token"] == app.state.auth_token
    assert data["token"] != app.state.extension_auth_token


@pytest.mark.parametrize(
    "origin",
    [
        "tauri://localhost",
        "http://tauri.localhost",
        "https://tauri.localhost",
    ],
)
def test_handshake_rejects_tauri_origins_even_with_dev_flag(
    client, monkeypatch, origin
):
    """Tauri WebView origins never get a token from the handshake."""
    monkeypatch.setenv("LEXICON_DEV_ORIGINS", "1")
    response = client.post("/auth/handshake", headers={"Origin": origin})
    assert response.status_code == 403
    assert "token" not in response.json()


def test_handshake_accepts_extra_chrome_extension_origin(client, monkeypatch):
    """LEXICON_EXTENSION_ORIGINS must still allow an extra Chrome origin."""
    origin = "chrome-extension://abcdefghijklmnopabcdefghijklmnop"
    monkeypatch.delenv("LEXICON_DEV_ORIGINS", raising=False)
    monkeypatch.setenv("LEXICON_EXTENSION_ORIGINS", origin)
    response = client.post("/auth/handshake", headers={"Origin": origin})
    assert response.status_code == 200
    assert response.json()["token"] == app.state.extension_auth_token
    assert response.json()["token"] != app.state.auth_token


def test_handshake_rejects_web_origins_from_extension_override(client, monkeypatch):
    """The extension override must not enable localhost or Tauri origins."""
    monkeypatch.delenv("LEXICON_DEV_ORIGINS", raising=False)
    monkeypatch.setenv(
        "LEXICON_EXTENSION_ORIGINS",
        "http://localhost:5173,tauri://localhost",
    )
    for origin in ("http://localhost:5173", "tauri://localhost"):
        response = client.post("/auth/handshake", headers={"Origin": origin})
        assert response.status_code == 403, origin
        assert "token" not in response.json()


def test_handshake_accepts_pinned_chrome_extension(client):
    """Handshake must return the extension token for pinned Chrome origins."""
    response = client.post(
        "/auth/handshake",
        headers={"Origin": CHROME_EXTENSION_ORIGIN},
    )
    assert response.status_code == 200
    data = response.json()
    assert data["ok"] is True
    assert isinstance(data["token"], str)
    assert len(data["token"]) == 64
    assert data["token"] == app.state.extension_auth_token
    assert data["token"] != app.state.auth_token


def test_handshake_rejects_random_firefox_uuid_origin(client):
    """A random moz-extension UUID must not get a token from the handshake."""
    response = client.post(
        "/auth/handshake", headers={"Origin": FIREFOX_EXTENSION_ORIGIN}
    )
    assert response.status_code == 403
    assert response.json()["error"] == "forbidden"
    assert "token" not in response.json()


def test_pairing_code_exchange_is_one_time_and_persists_only_hash(client):
    """A valid code pairs once and the app data stores only the token hash."""
    origin = FIREFOX_EXTENSION_ORIGIN
    code = create_pairing_code(client)
    assert re.fullmatch(r"[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}", code)

    paired = client.post(
        "/auth/pair",
        headers={"Origin": origin},
        json={"code": code.lower()},
    )
    assert paired.status_code == 200, paired.text
    data = paired.json()
    assert data["ok"] is True
    assert re.fullmatch(r"[0-9a-f]{64}", data["token"])
    token = data["token"]
    assert token != app.state.auth_token
    assert token != app.state.extension_auth_token
    assert paired.headers.get("access-control-allow-origin") == origin

    pairing_path = auth.get_extension_pairing_path()
    stored = pairing_path.read_text(encoding="utf-8")
    assert token not in stored
    assert hashlib.sha256(token.encode("utf-8")).hexdigest() in stored

    accepted = client.get(
        "/dictionary",
        headers={"Authorization": f"Bearer {token}", "Origin": origin},
    )
    assert accepted.status_code == 200
    denied = client.get(
        "/ai/preference",
        headers={"Authorization": f"Bearer {token}", "Origin": origin},
    )
    assert denied.status_code == 403

    reused = client.post(
        "/auth/pair",
        headers={"Origin": origin},
        json={"code": code},
    )
    assert reused.status_code == 403
    assert reused.json()["error"] == "invalid_pairing_code"
    assert "token" not in reused.json()


def test_pairing_code_expires_and_can_be_rotated(client, monkeypatch):
    """An expired code must fail, and a new desktop code must work."""
    now = [1000.0]
    monkeypatch.setattr(main, "_pairing_now", lambda: now[0])
    expired_code = create_pairing_code(client)
    now[0] += main.PAIRING_CODE_TTL_SECONDS + 1

    expired = client.post(
        "/auth/pair",
        headers={"Origin": FIREFOX_EXTENSION_ORIGIN},
        json={"code": expired_code},
    )
    assert expired.status_code == 403
    assert expired.json()["error"] == "invalid_pairing_code"
    assert "token" not in expired.json()

    fresh_code = create_pairing_code(client)
    paired = client.post(
        "/auth/pair",
        headers={"Origin": FIREFOX_EXTENSION_ORIGIN},
        json={"code": fresh_code},
    )
    assert paired.status_code == 200
    assert paired.json()["ok"] is True


def test_pairing_file_rejects_damaged_data():
    """A damaged pairing file and a malformed hash must fail closed."""
    path = auth.get_extension_pairing_path()
    token = auth.generate_extension_token()
    digest = auth.hash_token(token)
    path.write_text(
        json.dumps({"version": 1, "token_hash": digest}), encoding="utf-8"
    )
    assert auth.load_paired_extension_token_hash() == digest
    assert auth.validate_token_hash(token, digest) is True
    assert auth.validate_token_hash(token, "not-a-hash") is False

    for damaged in (
        "{bad json",
        json.dumps({"version": 2, "token_hash": digest}),
        json.dumps({"version": 1, "token_hash": "x"}),
        json.dumps(["not", "an", "object"]),
    ):
        path.write_text(damaged, encoding="utf-8")
        assert auth.load_paired_extension_token_hash() is None


def test_new_pairing_code_replaces_previous_code(client, monkeypatch):
    """Generating a new code must invalidate the previous active code."""
    codes = iter(("AAAA-BBBB", "CCCC-DDDD"))
    monkeypatch.setattr(auth, "generate_pairing_code", lambda: next(codes))
    first = create_pairing_code(client)
    second = create_pairing_code(client)
    assert first != second
    old = client.post(
        "/auth/pair",
        headers={"Origin": FIREFOX_EXTENSION_ORIGIN},
        json={"code": first},
    )
    assert old.status_code == 403
    assert "token" not in old.json()
    paired = client.post(
        "/auth/pair",
        headers={"Origin": FIREFOX_EXTENSION_ORIGIN},
        json={"code": second},
    )
    assert paired.status_code == 200


def test_pairing_endpoints_require_desktop_token_and_firefox_origin(
    client, extension_headers
):
    """Only the desktop token manages pairing. Only Firefox origins can pair."""
    initial = client.get("/extension/pairing", headers=desktop_headers())
    assert initial.status_code == 200
    assert initial.json() == {"ok": True, "paired": False}
    assert client.post("/extension/pairing-code").status_code == 401
    assert (
        client.post(
            "/extension/pairing-code", headers=extension_headers
        ).status_code
        == 403
    )
    assert (
        client.get("/extension/pairing", headers=extension_headers).status_code
        == 403
    )
    assert (
        client.delete("/extension/pairing", headers=extension_headers).status_code
        == 403
    )
    code = create_pairing_code(client)
    disallowed_origins = (
        None,
        "https://evil.example",
        CHROME_EXTENSION_ORIGIN,
        "moz-extension://not-a-valid-uuid",
    )
    for origin in disallowed_origins:
        headers = {} if origin is None else {"Origin": origin}
        response = client.post("/auth/pair", headers=headers, json={"code": code})
        assert response.status_code == 403
        assert "token" not in response.json()
    wrong = client.post(
        "/auth/pair",
        headers={"Origin": FIREFOX_EXTENSION_ORIGIN},
        json={"code": wrong_pairing_code(code)},
    )
    assert wrong.status_code == 403
    assert "token" not in wrong.json()
    still_valid = client.post(
        "/auth/pair",
        headers={"Origin": FIREFOX_EXTENSION_ORIGIN},
        json={"code": code},
    )
    assert still_valid.status_code == 200


def test_pairing_code_locks_after_failed_attempts(client):
    """A code must become invalid after the allowed failed attempts."""
    code = create_pairing_code(client)
    wrong = wrong_pairing_code(code)
    for _ in range(main.PAIRING_CODE_MAX_FAILURES):
        response = client.post(
            "/auth/pair",
            headers={"Origin": FIREFOX_EXTENSION_ORIGIN},
            json={"code": wrong},
        )
        assert response.status_code == 403
    valid = client.post(
        "/auth/pair",
        headers={"Origin": FIREFOX_EXTENSION_ORIGIN},
        json={"code": code},
    )
    assert valid.status_code == 403
    assert valid.json()["error"] == "invalid_pairing_code"
    assert "token" not in valid.json()

    fresh_code = create_pairing_code(client)
    fresh = client.post(
        "/auth/pair",
        headers={"Origin": FIREFOX_EXTENSION_ORIGIN},
        json={"code": fresh_code},
    )
    assert fresh.status_code == 200


def test_paired_token_survives_restart_and_revocation_returns_401():
    """A paired token survives a daemon restart and revocation revokes it at once."""
    with TestClient(app) as first:
        code = create_pairing_code(first)
        paired = first.post(
            "/auth/pair",
            headers={"Origin": FIREFOX_EXTENSION_ORIGIN},
            json={"code": code},
        )
        assert paired.status_code == 200
        token = paired.json()["token"]
        accepted = first.get(
            "/dictionary",
            headers={"Authorization": f"Bearer {token}"},
        )
        assert accepted.status_code == 200

    with TestClient(app) as second:
        assert auth.get_extension_pairing_path().is_file()
        persisted = second.get(
            "/dictionary",
            headers={
                "Authorization": f"Bearer {token}",
                "Origin": FIREFOX_EXTENSION_ORIGIN,
            },
        )
        assert persisted.status_code == 200
        status = second.get("/extension/pairing", headers=desktop_headers())
        assert status.status_code == 200
        assert status.json()["paired"] is True

        revoked = second.delete("/extension/pairing", headers=desktop_headers())
        assert revoked.status_code == 200
        assert revoked.json() == {"ok": True, "paired": False}
        assert not auth.get_extension_pairing_path().exists()
        rejected = second.get(
            "/dictionary",
            headers={
                "Authorization": f"Bearer {token}",
                "Origin": FIREFOX_EXTENSION_ORIGIN,
            },
        )
        assert rejected.status_code == 401
        status = second.get("/extension/pairing", headers=desktop_headers())
        assert status.json()["paired"] is False


def test_authenticated_request_succeeds_with_handshake_token(client):
    """Requests with the extension handshake token must succeed on allowed routes."""
    handshake = client.post(
        "/auth/handshake",
        headers={"Origin": CHROME_EXTENSION_ORIGIN},
    )
    token = handshake.json()["token"]
    assert token == app.state.extension_auth_token

    response = client.get(
        "/dictionary",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert response.status_code == 200
    assert response.json()["ok"] is True


def test_extension_token_succeeds_on_allowed_routes(
    client, extension_headers, monkeypatch
):
    """The extension token must reach every allowed extension route."""

    class StubBackend:
        name = "bundled"
        model_key = "2b"

        def _chat_models(self):
            return []

        def _models(self):
            return []

        def loaded_models(self):
            return []

        def server_reachable(self):
            return False

        def authentication_required(self):
            return False

        def complete(self, *_args, **_kwargs):
            return "Rewritten."

    prefs = {"backend": "bundled", "model_key": "2b"}
    monkeypatch.setattr(main, "OllamaBackend", lambda *_a, **_k: StubBackend())
    monkeypatch.setattr(main, "LMStudioBackend", lambda *_a, **_k: StubBackend())
    monkeypatch.setattr(main, "load_prefs", lambda: dict(prefs))
    monkeypatch.setattr(main, "public_prefs", lambda _prefs=None: dict(prefs))
    monkeypatch.setattr(main, "get_backend", lambda *_a, **_k: StubBackend())
    monkeypatch.setattr(
        main,
        "get_loaded_bundled_model_info",
        lambda: {"loaded": False, "model_key": None, "device": None},
    )
    monkeypatch.setattr(
        main, "get_upgrade_info", lambda _key: {"upgrade_available": False}
    )
    monkeypatch.setattr(main, "get_hardware_diagnostics", lambda: {})
    monkeypatch.setattr(main, "gpu_summary_from_diagnostics", lambda _diag: {})
    monkeypatch.setattr(main, "active_model_download", lambda: None)
    monkeypatch.setattr(main, "models_ready", lambda: {"2b": True})
    monkeypatch.setattr(
        main.gpu_manager, "active_package_download", lambda: None
    )
    monkeypatch.setattr(
        main, "get_dictionary", lambda: {"words": [], "revision": 1}
    )
    monkeypatch.setattr(
        main,
        "add_dictionary_word",
        lambda word: {"words": [word], "revision": 2},
    )
    monkeypatch.setattr(
        main,
        "remove_dictionary_word",
        lambda _word: {"words": [], "revision": 3},
    )
    monkeypatch.setattr(main, "check_text", lambda *_a, **_k: [])

    cases = [
        ("GET", "/dictionary", None, "words"),
        ("POST", "/dictionary/add", {"word": "lexicon"}, "words"),
        ("POST", "/dictionary/remove", {"word": "lexicon"}, "words"),
        ("POST", "/grammar/check", {"text": "Hello"}, "matches"),
        ("POST", "/transform", {"prompt": "Rewrite.", "text": "Hi."}, "text"),
        ("GET", "/ai/status", None, "ollama_available"),
        ("GET", "/ai/status/lite", None, "models_ready"),
        ("POST", "/extension/open-ai-settings", None, "desktop_available"),
    ]
    for method, path, body, expected_key in cases:
        response = client.request(
            method, path, headers=extension_headers, json=body
        )
        assert response.status_code == 200, (method, path, response.text)
        assert expected_key in response.json(), (method, path, response.json())


@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("POST", "/shutdown"),
        ("POST", "/ai/restart"),
        ("POST", "/ai/load"),
        ("POST", "/model/load"),
        ("POST", "/ai/unload"),
        ("POST", "/model/unload"),
        ("POST", "/languagetool/unload"),
        ("GET", "/model/status"),
        ("GET", "/ai/hardware"),
        ("GET", "/ai/gpu/packages"),
        ("POST", "/ai/gpu/packages/install"),
        ("POST", "/ai/gpu/packages/cancel"),
        ("POST", "/ai/gpu/packages/uninstall"),
        ("POST", "/ai/gpu/packages/activate"),
        ("POST", "/ai/hardware/settings"),
        ("GET", "/ai/preference"),
        ("POST", "/ai/preference"),
        ("POST", "/proofreading/language"),
        ("POST", "/model/cancel"),
        ("POST", "/transform/cancel"),
        ("POST", "/model/delete"),
        ("POST", "/model/cleanup-legacy"),
        ("POST", "/model/verify"),
        ("POST", "/model/download"),
        ("POST", "/desktop/ui-action/claim"),
    ],
)
def test_extension_token_gets_403_on_desktop_only_routes(
    client, extension_headers, method, path
):
    """The extension token must not reach desktop-only routes."""
    headers = {**extension_headers, "Origin": CHROME_EXTENSION_ORIGIN}
    response = client.request(method, path, headers=headers)
    assert response.status_code == 403
    assert response.json() == {
        "error": "forbidden",
        "detail": "Token scope does not allow this endpoint",
    }
    assert response.headers.get("access-control-allow-origin") == CHROME_EXTENSION_ORIGIN


class BlockingTransformBackend:
    """Hold each transform until the test releases it or a caller cancels it."""

    def __init__(self):
        self.started = {}
        self.release = threading.Event()

    def complete(self, _prompt, text, *, cancel_event, **_opts):
        self.started[text].set()
        while not self.release.is_set() and not cancel_event.is_set():
            cancel_event.wait(0.005)
        if cancel_event.is_set():
            raise main.InferenceCancelled("Transform cancelled.")
        return f"Done: {text}"


@pytest.fixture
def transforms(client, monkeypatch):
    """Yield a function that starts a held transform, and the release event."""
    backend = BlockingTransformBackend()
    monkeypatch.setattr(main, "get_backend", lambda: backend)

    def start(headers, text, request_id=None):
        started = backend.started[text] = threading.Event()
        future = executor.submit(
            client.post,
            "/transform",
            headers=headers,
            json={"prompt": "Rewrite.", "text": text, "request_id": request_id},
        )
        assert started.wait(5), "The transform did not start."
        return future

    with ThreadPoolExecutor(max_workers=2) as executor:
        try:
            yield start, backend.release
        finally:
            backend.release.set()


@pytest.fixture
def caller_headers(client, extension_headers):
    """Return the bearer header for each kind of authenticated caller."""
    paired = client.post(
        "/auth/pair",
        headers={"Origin": FIREFOX_EXTENSION_ORIGIN},
        json={"code": create_pairing_code(client)},
    )
    assert paired.status_code == 200, paired.text
    return {
        "desktop": desktop_headers(),
        "chrome": extension_headers,
        "firefox": {"Authorization": f"Bearer {paired.json()['token']}"},
    }


@pytest.mark.parametrize(
    ("first", "second"),
    [
        ("desktop", "chrome"),
        ("desktop", "firefox"),
        ("chrome", "desktop"),
        ("chrome", "firefox"),
    ],
)
def test_transform_request_id_does_not_collide_across_callers(
    transforms, caller_headers, first, second
):
    """A caller must not cancel or replace the job of a different caller."""
    start, release = transforms
    first_job = start(caller_headers[first], "first", "shared-id")
    second_job = start(caller_headers[second], "second", "shared-id")
    release.set()

    first_response = first_job.result(timeout=5)
    second_response = second_job.result(timeout=5)

    assert first_response.status_code == 200, first_response.text
    assert first_response.json() == {"text": "Done: first"}
    assert second_response.status_code == 200, second_response.text
    assert second_response.json() == {"text": "Done: second"}
    assert main._transform_jobs == {}


def test_transform_cancel_stops_only_the_desktop_job(
    client, transforms, caller_headers
):
    """Desktop cancel must not stop an extension job that has the same ID."""
    start, release = transforms
    extension_job = start(caller_headers["chrome"], "extension", "shared-id")
    desktop_job = start(caller_headers["desktop"], "desktop", "shared-id")

    cancel = client.post(
        "/transform/cancel",
        headers=caller_headers["desktop"],
        json={"request_id": "shared-id"},
    )
    assert cancel.status_code == 200
    assert cancel.json() == {"cancelled": True, "request_id": "shared-id"}
    desktop_response = desktop_job.result(timeout=5)
    assert desktop_response.status_code == 499
    assert desktop_response.json() == {"error": "cancelled"}

    # Only the extension job remains, so desktop cancel finds no job.
    repeat = client.post(
        "/transform/cancel",
        headers=caller_headers["desktop"],
        json={"request_id": "shared-id"},
    )
    assert repeat.json() == {"cancelled": False, "request_id": "shared-id"}

    release.set()
    assert extension_job.result(timeout=5).status_code == 200
    assert main._transform_jobs == {}


def test_transform_cancel_from_extension_leaves_the_desktop_job_active(
    client, transforms, caller_headers
):
    """The 403 for an extension cancel must have no effect on the desktop job."""
    start, release = transforms
    desktop_job = start(caller_headers["desktop"], "desktop", "shared-id")

    denied = client.post(
        "/transform/cancel",
        headers=caller_headers["chrome"],
        json={"request_id": "shared-id"},
    )
    assert denied.status_code == 403

    release.set()
    assert desktop_job.result(timeout=5).status_code == 200


@pytest.mark.parametrize("caller", ["desktop", "chrome", "firefox"])
def test_transform_same_caller_replaces_its_active_job(
    transforms, caller_headers, caller
):
    """A caller that repeats its own request ID must replace its older job."""
    start, release = transforms
    older_job = start(caller_headers[caller], "older", "repeated-id")
    newer_job = start(caller_headers[caller], "newer", "repeated-id")

    assert older_job.result(timeout=5).status_code == 499
    release.set()
    newer_response = newer_job.result(timeout=5)
    assert newer_response.status_code == 200
    assert newer_response.json() == {"text": "Done: newer"}
    assert main._transform_jobs == {}


def test_transform_without_request_id_keeps_same_caller_jobs_separate(
    transforms, caller_headers
):
    """The browser extension sends no request ID, so its jobs must not collide."""
    start, release = transforms
    first_job = start(caller_headers["chrome"], "first")
    second_job = start(caller_headers["chrome"], "second")
    release.set()

    assert first_job.result(timeout=5).status_code == 200
    assert second_job.result(timeout=5).status_code == 200
    assert main._transform_jobs == {}


def test_desktop_token_reaches_desktop_only_endpoint(client, monkeypatch):
    """The desktop token must keep full access to desktop-only routes."""
    monkeypatch.setattr(main, "public_prefs", lambda: {"backend": "bundled"})
    response = client.get(
        "/ai/preference",
        headers={"Authorization": f"Bearer {app.state.auth_token}"},
    )
    assert response.status_code == 200
    assert response.json()["backend"] == "bundled"


def test_unauthorized_response_includes_cors_for_allowed_origins(client):
    """401 responses must include CORS headers for trusted desktop and extension origins."""
    allowed_origins = [
        "http://tauri.localhost",
        "tauri://localhost",
        "https://tauri.localhost",
        CHROME_EXTENSION_ORIGIN,
        "moz-extension://9a08d798-af1b-4572-95ab-9d6866517ade",
    ]
    for origin in allowed_origins:
        response = client.get(
            "/dictionary",
            headers={"Authorization": "Bearer expired-token", "Origin": origin},
        )
        assert response.status_code == 401
        assert response.headers.get("access-control-allow-origin") == origin


def test_packaged_unauthorized_response_omits_cors_for_local_dev_origins(
    client, monkeypatch
):
    """Packaged builds must not allow CORS from local development origins."""
    monkeypatch.delenv("LEXICON_DEV_ORIGINS", raising=False)
    for origin in (
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost",
        "http://localhost:18000",
    ):
        response = client.get(
            "/dictionary",
            headers={"Authorization": "Bearer expired-token", "Origin": origin},
        )
        assert response.status_code == 401
        assert "access-control-allow-origin" not in response.headers


def test_dev_flag_mode_allows_local_vite_cors_and_handshake(tmp_path):
    """Dev-flag mode must allow local Vite CORS and handshake requests."""
    token_path = tmp_path / "auth_token"
    pairing_path = tmp_path / "extension_pairing.json"
    script = (
        "import sys\n"
        "from pathlib import Path\n"
        f"sys.path.insert(0, {str(BACKEND_DIR)!r})\n"
        "import auth\n"
        f"auth.get_auth_token_path = lambda: Path({str(token_path)!r})\n"
        f"auth.get_extension_pairing_path = lambda: Path({str(pairing_path)!r})\n"
        "from fastapi.testclient import TestClient\n"
        "from main import app\n"
        "with TestClient(app) as client:\n"
        "    origin = 'http://localhost:5173'\n"
        "    handshake = client.post('/auth/handshake', headers={'Origin': origin})\n"
        "    assert handshake.status_code == 200, handshake.text\n"
        "    assert handshake.headers.get('access-control-allow-origin') == origin\n"
        "    assert handshake.json()['token'] == app.state.auth_token\n"
        "    headers = {'Origin': origin, 'Authorization': 'Bearer wrong'}\n"
        "    unauth = client.get('/dictionary', headers=headers)\n"
        "    assert unauth.status_code == 401\n"
        "    assert unauth.headers.get('access-control-allow-origin') == origin\n"
    )
    env = os.environ.copy()
    env["LEXICON_DEV_ORIGINS"] = "1"
    env.pop("LEXICON_EXTENSION_ORIGINS", None)
    result = subprocess.run(
        [sys.executable, "-c", script],
        cwd=str(BACKEND_DIR),
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )
    assert result.returncode == 0, result.stderr


def test_unauthorized_response_omits_cors_for_disallowed_origin(client):
    """401 responses must omit CORS headers when the origin is untrusted."""
    for origin in (
        "https://malicious-website.com",
        "chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        "moz-extension://not-a-valid-uuid",
    ):
        response = client.get(
            "/dictionary",
            headers={"Authorization": "Bearer expired-token", "Origin": origin},
        )
        assert response.status_code == 401
        assert "access-control-allow-origin" not in response.headers


def test_preflight_options_allows_authorization_header(client):
    """CORS preflight requests must continue passing for trusted origins."""
    response = client.options(
        "/grammar/check",
        headers={
            "Origin": "http://tauri.localhost",
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "Authorization,Content-Type",
        },
    )
    assert response.status_code == 200
    assert response.headers.get("access-control-allow-origin") == "http://tauri.localhost"


def test_desktop_ui_action_endpoints_require_auth(client):
    """Both relay endpoints must reject unauthenticated requests with 401."""
    assert client.post("/extension/open-ai-settings").status_code == 401
    assert client.post("/desktop/ui-action/claim").status_code == 401


def test_open_ai_settings_reports_unavailable_without_desktop_heartbeat(
    client, extension_headers, monkeypatch
):
    """A missing or stale desktop poll must return unavailable without cooldown."""
    now = 100.0
    monkeypatch.setattr(main, "_desktop_ui_now", lambda: now)
    app.state.ai_settings_request_id = 0
    app.state.ai_settings_requested_at = 0.0
    app.state.ai_settings_last_triggered_at = 0.0
    app.state.desktop_ui_last_poll_at = 0.0

    first = client.post("/extension/open-ai-settings", headers=extension_headers)
    assert first.status_code == 200
    assert first.json() == {"ok": True, "queued": False, "desktop_available": False}

    # Immediate repeat stays 200 because nothing was queued.
    second = client.post("/extension/open-ai-settings", headers=extension_headers)
    assert second.status_code == 200
    assert second.json() == {"ok": True, "queued": False, "desktop_available": False}


def test_open_ai_settings_queues_and_claim_consumes_once(
    client, extension_headers, monkeypatch
):
    """A fresh desktop poll allows queuing once and consuming once."""
    clock = {"now": 200.0}
    monkeypatch.setattr(main, "_desktop_ui_now", lambda: clock["now"])
    app.state.ai_settings_request_id = 0
    app.state.ai_settings_requested_at = 0.0
    app.state.ai_settings_last_triggered_at = 0.0
    app.state.desktop_ui_last_poll_at = 0.0

    poll = client.post("/desktop/ui-action/claim", headers=desktop_headers())
    assert poll.status_code == 200
    assert poll.json() == {"ok": True, "action": None}

    clock["now"] += 1.0
    queued = client.post("/extension/open-ai-settings", headers=extension_headers)
    assert queued.status_code == 200
    assert queued.json() == {"ok": True, "queued": True, "desktop_available": True}

    # Cooldown rejects an immediate repeat while desktop is available.
    repeat = client.post("/extension/open-ai-settings", headers=extension_headers)
    assert repeat.status_code == 429
    assert repeat.json() == {"ok": False, "error": "rate_limited"}

    claimed = client.post("/desktop/ui-action/claim", headers=desktop_headers())
    assert claimed.status_code == 200
    assert claimed.json() == {"ok": True, "action": "open_ai_settings"}

    empty = client.post("/desktop/ui-action/claim", headers=desktop_headers())
    assert empty.status_code == 200
    assert empty.json() == {"ok": True, "action": None}


def test_open_ai_settings_expires_after_ttl(client, extension_headers, monkeypatch):
    """A queued action must expire after the TTL so stale focus events never fire."""
    clock = {"now": 300.0}
    monkeypatch.setattr(main, "_desktop_ui_now", lambda: clock["now"])
    app.state.ai_settings_request_id = 0
    app.state.ai_settings_requested_at = 0.0
    app.state.ai_settings_last_triggered_at = 0.0
    app.state.desktop_ui_last_poll_at = 0.0
    try:
        assert (
            client.post("/desktop/ui-action/claim", headers=desktop_headers()).status_code
            == 200
        )
        queued = client.post("/extension/open-ai-settings", headers=extension_headers)
        assert queued.status_code == 200
        assert queued.json()["queued"] is True

        clock["now"] += main.AI_SETTINGS_REQUEST_TTL_SECONDS + 1.0
        expired = client.post("/desktop/ui-action/claim", headers=desktop_headers())
        assert expired.status_code == 200
        assert expired.json() == {"ok": True, "action": None}

        # After cooldown passes and desktop heartbeat is fresh again, queuing works.
        again = client.post("/extension/open-ai-settings", headers=extension_headers)
        assert again.status_code == 200
        assert again.json() == {"ok": True, "queued": True, "desktop_available": True}
    finally:
        app.state.ai_settings_request_id = 0
        app.state.ai_settings_requested_at = 0.0
        app.state.ai_settings_last_triggered_at = 0.0
        app.state.desktop_ui_last_poll_at = 0.0


def test_background_traffic_and_malformed_code_preserve_active_pairing_code(client):
    """Unpaired probes, handshake rejects, and malformed codes must not break /auth/pair."""
    code = create_pairing_code(client)

    assert client.get("/extension/ping").status_code == 200
    assert (
        client.post("/auth/handshake", headers={"Origin": FIREFOX_EXTENSION_ORIGIN}).status_code
        == 403
    )
    assert (
        client.get("/dictionary", headers={"Origin": FIREFOX_EXTENSION_ORIGIN}).status_code
        == 401
    )
    assert (
        client.get("/ai/status/lite", headers={"Origin": FIREFOX_EXTENSION_ORIGIN}).status_code
        == 401
    )
    for _ in range(6):
        malformed = client.post(
            "/auth/pair",
            headers={"Origin": FIREFOX_EXTENSION_ORIGIN},
            json={"code": "BAD"},
        )
        assert malformed.status_code == 403
        assert malformed.json()["error"] == "invalid_pairing_code"

    paired = client.post(
        "/auth/pair",
        headers={"Origin": FIREFOX_EXTENSION_ORIGIN},
        json={"code": code},
    )
    assert paired.status_code == 200
    assert paired.json()["ok"] is True
    assert paired.json()["scope"] == "extension"
