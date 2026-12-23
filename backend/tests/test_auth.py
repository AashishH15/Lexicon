"""Authentication tests for local loopback API.

These tests verify bearer token generation, validation, and endpoint security.
"""

import os
import re
import subprocess
import sys
import types
from pathlib import Path
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import auth  # noqa: E402
from main import app  # noqa: E402

CHROME_EXTENSION_ORIGIN = "chrome-extension://egcfmlgpcidpanppnampkkdknogccpjg"


@pytest.fixture
def client():
    """Run the app lifespan so requests use the lifespan auth token."""
    with TestClient(app) as test_client:
        yield test_client


def test_generate_token_format():
    """The generated token must be a 64-character hexadecimal string."""
    token = auth.generate_token()
    assert isinstance(token, str)
    assert len(token) == 64
    int(token, 16)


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
    script = (
        "import sys\n"
        "from pathlib import Path\n"
        f"sys.path.insert(0, {str(BACKEND_DIR)!r})\n"
        "import auth\n"
        f"auth.get_auth_token_path = lambda: Path({str(token_path)!r})\n"
        "import main\n"
        f"assert not Path({str(token_path)!r}).exists()\n"
        "assert not getattr(main.app.state, 'auth_token', None)\n"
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
    """Lifespan creates one token. Requests must not create more tokens."""
    calls = []
    original = auth.get_or_create_token

    def counting_get_or_create():
        calls.append(1)
        return original()

    with patch.object(auth, "get_or_create_token", side_effect=counting_get_or_create):
        with TestClient(app) as client:
            token = app.state.auth_token
            token_file = auth.get_auth_token_path()
            assert token_file.read_text(encoding="utf-8") == token
            handshake = client.post(
                "/auth/handshake",
                headers={"Origin": CHROME_EXTENSION_ORIGIN},
            )
            assert handshake.status_code == 200
            assert handshake.json()["token"] == token
            dictionary = client.get(
                "/dictionary",
                headers={"Authorization": f"Bearer {token}"},
            )
            assert dictionary.status_code == 200

    assert len(calls) == 1
    assert not token_file.exists()


def test_requests_without_lifespan_do_not_create_token():
    """A request must not replace the missing lifespan token."""
    had_token = hasattr(app.state, "auth_token")
    original = getattr(app.state, "auth_token", None)
    if had_token:
        delattr(app.state, "auth_token")
    try:
        client = TestClient(app)
        handshake = client.post(
            "/auth/handshake",
            headers={"Origin": CHROME_EXTENSION_ORIGIN},
        )
        assert handshake.status_code == 503
        assert handshake.json()["error"] == "auth_unavailable"

        protected = client.get("/dictionary")
        assert protected.status_code == 401
        assert not auth.get_auth_token_path().exists()
    finally:
        if had_token:
            app.state.auth_token = original


def test_restarted_session_uses_injected_token_and_rejects_old_token(monkeypatch):
    """A new session must use the injected token and reject the old token."""
    stale_token = auth.generate_token()
    fresh_token = auth.generate_token()
    monkeypatch.setenv("LEXICON_AUTH_TOKEN", stale_token)
    with TestClient(app) as client:
        handshake = client.post(
            "/auth/handshake",
            headers={"Origin": CHROME_EXTENSION_ORIGIN},
        )
        assert handshake.status_code == 200
        assert handshake.json()["token"] == stale_token

    monkeypatch.setenv("LEXICON_AUTH_TOKEN", fresh_token)
    with TestClient(app) as client:
        old_token_response = client.get(
            "/dictionary",
            headers={"Authorization": f"Bearer {stale_token}"},
        )
        assert old_token_response.status_code == 401
        new_token_response = client.get(
            "/dictionary",
            headers={"Authorization": f"Bearer {fresh_token}"},
        )
        assert new_token_response.status_code == 200


def test_save_auth_token_file_applies_windows_dacl_on_nt(tmp_path, monkeypatch):
    """The Windows save path must apply the user-only DACL helper."""
    token_file = tmp_path / "auth_token"
    calls = []
    monkeypatch.setattr(auth, "get_auth_token_path", lambda: token_file)
    monkeypatch.setattr(auth, "os", types.SimpleNamespace(name="nt"))
    monkeypatch.setattr(
        auth,
        "_apply_current_user_only_dacl",
        lambda path: calls.append(path),
        raising=False,
    )

    auth.save_auth_token_file("secret-token")

    assert calls == [token_file]
    assert token_file.read_text(encoding="utf-8") == "secret-token"


def test_save_auth_token_file_does_not_write_token_when_dacl_fails(
    tmp_path, monkeypatch
):
    """A failed DACL update must leave an empty file, not the token."""
    token_file = tmp_path / "auth_token"
    monkeypatch.setattr(auth, "get_auth_token_path", lambda: token_file)
    monkeypatch.setattr(auth, "os", types.SimpleNamespace(name="nt"))

    def fail_dacl(path):
        raise OSError("dacl update failed")

    monkeypatch.setattr(
        auth, "_apply_current_user_only_dacl", fail_dacl, raising=False
    )
    token_file.write_text("old-token", encoding="utf-8")

    with pytest.raises(OSError, match="dacl update failed"):
        auth.save_auth_token_file("secret-token")

    assert not token_file.exists() or token_file.read_text(encoding="utf-8") == ""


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
    ],
)
def test_handshake_rejects_untrusted_or_missing_origins(client, origin):
    """Handshake must reject missing origins and unpinned or malformed extensions."""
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
    assert response.json()["token"] == app.state.auth_token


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
    """Handshake must return the active session token for pinned Chrome origins."""
    response = client.post(
        "/auth/handshake",
        headers={"Origin": CHROME_EXTENSION_ORIGIN},
    )
    assert response.status_code == 200
    data = response.json()
    assert data["ok"] is True
    assert isinstance(data["token"], str)
    assert len(data["token"]) == 64
    assert data["token"] == app.state.auth_token


def test_handshake_accepts_valid_firefox_extension(client):
    """Handshake must accept valid moz-extension UUID origins."""
    origin = "moz-extension://9a08d798-af1b-4572-95ab-9d6866517ade"
    response = client.post("/auth/handshake", headers={"Origin": origin})
    assert response.status_code == 200
    data = response.json()
    assert data["ok"] is True
    assert isinstance(data["token"], str)
    assert len(data["token"]) == 64
    assert data["token"] == app.state.auth_token


def test_authenticated_request_succeeds_with_handshake_token(client):
    """Requests with a token from the handshake must succeed."""
    handshake = client.post(
        "/auth/handshake",
        headers={"Origin": CHROME_EXTENSION_ORIGIN},
    )
    token = handshake.json()["token"]

    response = client.get(
        "/dictionary",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert response.status_code == 200
    assert response.json()["ok"] is True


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
    script = (
        "import sys\n"
        "from pathlib import Path\n"
        f"sys.path.insert(0, {str(BACKEND_DIR)!r})\n"
        "import auth\n"
        f"auth.get_auth_token_path = lambda: Path({str(token_path)!r})\n"
        "from fastapi.testclient import TestClient\n"
        "from main import app\n"
        "with TestClient(app) as client:\n"
        "    origin = 'http://localhost:5173'\n"
        "    handshake = client.post('/auth/handshake', headers={'Origin': origin})\n"
        "    assert handshake.status_code == 200, handshake.text\n"
        "    assert handshake.headers.get('access-control-allow-origin') == origin\n"
        "    assert handshake.json()['token'] == app.state.auth_token\n"
        "    unauth = client.get('/dictionary', headers={'Origin': origin, 'Authorization': 'Bearer wrong'})\n"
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
