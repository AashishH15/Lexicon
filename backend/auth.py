"""Authentication module for the Lexicon loopback daemon.

This module manages bearer tokens, extension pairing, and token validation.
All comments and docstrings in this file follow ASD-STE100 rules.
"""

import hashlib
import hmac
import json
import os
import secrets
import tempfile
from pathlib import Path

TOKEN_BYTE_LENGTH = 32
PAIRING_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
PAIRING_CODE_LENGTH = 8
PAIRING_CODE_TTL_SECONDS = 300


def generate_token() -> str:
    """Generate a random 64-character hexadecimal bearer token.

    The function uses secrets.token_hex for cryptographic security.
    """
    return secrets.token_hex(TOKEN_BYTE_LENGTH)


def generate_extension_token() -> str:
    """Generate a random token for a browser extension.

    The function uses the same 32-byte source as the desktop token. The
    daemon keeps the Chrome session token in memory only. Firefox pairing
    stores only the token hash in app data.
    """
    return generate_token()


def get_auth_token_path() -> Path:
    """Resolve the platform path for the ephemeral auth token file.

    The path points to the user local application data directory.
    """
    if os.name == "nt":
        base = os.environ.get("LOCALAPPDATA") or os.environ.get("APPDATA")
        if base:
            return Path(base) / "Lexicon" / "auth_token"
        return Path.home() / ".lexicon" / "auth_token"

    if os.uname().sysname == "Darwin":
        return Path.home() / "Library" / "Application Support" / "Lexicon" / "auth_token"

    runtime_dir = os.environ.get("XDG_RUNTIME_DIR")
    if runtime_dir:
        return Path(runtime_dir) / "lexicon" / "auth_token"
    return Path.home() / ".local" / "share" / "lexicon" / "auth_token"


def get_extension_pairing_path() -> Path:
    """Resolve the persisted extension pairing file in app data.

    The file survives a daemon restart. It holds only a token hash.
    """
    if os.name == "nt":
        base = os.environ.get("APPDATA") or os.environ.get("LOCALAPPDATA")
        if base:
            return Path(base) / "Lexicon" / "extension_pairing.json"
        return Path.home() / ".lexicon" / "extension_pairing.json"

    if os.uname().sysname == "Darwin":
        return (
            Path.home()
            / "Library"
            / "Application Support"
            / "Lexicon"
            / "extension_pairing.json"
        )

    data_dir = os.environ.get("XDG_DATA_HOME")
    if data_dir:
        return Path(data_dir) / "Lexicon" / "extension_pairing.json"
    return Path.home() / ".local" / "share" / "Lexicon" / "extension_pairing.json"


def generate_pairing_code() -> str:
    """Generate a short one-time pairing code.

    The code uses an unambiguous alphabet and is grouped for entry.
    """
    raw = "".join(
        secrets.choice(PAIRING_CODE_ALPHABET)
        for _ in range(PAIRING_CODE_LENGTH)
    )
    return f"{raw[:4]}-{raw[4:]}"


def normalize_pairing_code(value: object) -> str:
    """Return a normalized pairing code, or an empty string if invalid."""
    if not isinstance(value, str):
        return ""
    raw = "".join(ch for ch in value.upper() if ch not in " -\t\r\n")
    if len(raw) != PAIRING_CODE_LENGTH:
        return ""
    if any(ch not in PAIRING_CODE_ALPHABET for ch in raw):
        return ""
    return raw


def hash_token(token: str) -> str:
    """Return the SHA-256 hex digest for a bearer token."""
    return hashlib.sha256(str(token).encode("utf-8")).hexdigest()


def _is_token_hash(value: str) -> bool:
    """Return True when a value has the shape of a lowercase SHA-256 hex digest."""
    return len(value) == 64 and all(ch in "0123456789abcdef" for ch in value)


def validate_token_hash(provided: str | None, expected_hash: str) -> bool:
    """Compare a candidate token to a stored token hash in constant time."""
    if not provided or not expected_hash:
        return False
    stored = str(expected_hash).strip().lower()
    if not _is_token_hash(stored):
        return False
    candidate = hash_token(str(provided).strip())
    return hmac.compare_digest(candidate, stored)


def _write_restricted_text(path: Path, content: str) -> None:
    """Write text with owner-only permissions, or raise OSError."""
    path.parent.mkdir(parents=True, exist_ok=True)
    if os.name != "nt":
        fd = os.open(str(path), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        # os.open does not change the mode of a file that already exists.
        os.fchmod(fd, 0o600)
        with open(fd, "w", encoding="utf-8") as file:
            file.write(content)
        return
    # Restrict the temp file DACL before writing content, then replace atomically.
    fd, tmp_name = tempfile.mkstemp(
        prefix=f".{path.name}.",
        suffix=".tmp",
        dir=str(path.parent),
    )
    os.close(fd)
    tmp_path = Path(tmp_name)
    try:
        _apply_current_user_only_dacl(tmp_path)
        with tmp_path.open("w", encoding="utf-8") as file:
            file.write(content)
            file.flush()
            os.fsync(file.fileno())
        os.replace(tmp_path, path)
    finally:
        tmp_path.unlink(missing_ok=True)


def save_paired_extension_token(token: str) -> Path:
    """Save only the paired token hash in app data."""
    path = get_extension_pairing_path()
    payload = json.dumps(
        {"version": 1, "token_hash": hash_token(token)},
        separators=(",", ":"),
    )
    _write_restricted_text(path, payload + "\n")
    return path


def load_paired_extension_token_hash() -> str | None:
    """Read the saved pairing hash. A missing or damaged file fails closed."""
    path = get_extension_pairing_path()
    try:
        with path.open("r", encoding="utf-8") as stream:
            data = json.load(stream)
    except (OSError, ValueError):
        # A missing or damaged pairing file must not authenticate any token.
        return None
    if not isinstance(data, dict) or data.get("version") != 1:
        return None
    value = data.get("token_hash")
    if not isinstance(value, str):
        return None
    value = value.strip().lower()
    if not _is_token_hash(value):
        return None
    return value


def clear_paired_extension_token() -> None:
    """Delete the persisted extension pairing file."""
    path = get_extension_pairing_path()
    try:
        path.unlink()
    except FileNotFoundError:
        return


def _apply_current_user_only_dacl(path: Path) -> None:
    """Set a Windows DACL that gives full access to the current user only.

    The function removes inherited access control entries.
    It adds one explicit entry for the current user SID.
    It raises OSError when a Windows API call fails.
    """
    import ctypes
    from ctypes import wintypes

    TOKEN_QUERY = 0x0008
    TOKEN_USER_CLASS = 1
    SE_FILE_OBJECT = 1
    DACL_SECURITY_INFORMATION = 0x00000004
    PROTECTED_DACL_SECURITY_INFORMATION = 0x80000000
    GRANT_ACCESS = 1
    NO_INHERITANCE = 0
    TRUSTEE_IS_SID = 0
    TRUSTEE_IS_USER = 1
    FILE_ALL_ACCESS = 0x001F01FF

    class SID_AND_ATTRIBUTES(ctypes.Structure):
        _fields_ = [("Sid", ctypes.c_void_p), ("Attributes", wintypes.DWORD)]

    class TOKEN_USER(ctypes.Structure):
        _fields_ = [("User", SID_AND_ATTRIBUTES)]

    class TRUSTEE_W(ctypes.Structure):
        _fields_ = [
            ("pMultipleTrustee", ctypes.c_void_p),
            ("MultipleTrusteeOperation", ctypes.c_int),
            ("TrusteeForm", ctypes.c_int),
            ("TrusteeType", ctypes.c_int),
            ("ptstrName", ctypes.c_void_p),
        ]

    class EXPLICIT_ACCESS_W(ctypes.Structure):
        _fields_ = [
            ("grfAccessPermissions", wintypes.DWORD),
            ("grfAccessMode", ctypes.c_int),
            ("grfInheritance", wintypes.DWORD),
            ("Trustee", TRUSTEE_W),
        ]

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
    advapi32.SetEntriesInAclW.argtypes = [
        ctypes.c_ulong,
        ctypes.POINTER(EXPLICIT_ACCESS_W),
        ctypes.c_void_p,
        ctypes.POINTER(ctypes.c_void_p),
    ]
    advapi32.SetEntriesInAclW.restype = wintypes.DWORD
    advapi32.SetNamedSecurityInfoW.argtypes = [
        wintypes.LPWSTR,
        ctypes.c_int,
        wintypes.DWORD,
        ctypes.c_void_p,
        ctypes.c_void_p,
        ctypes.c_void_p,
        ctypes.c_void_p,
    ]
    advapi32.SetNamedSecurityInfoW.restype = wintypes.DWORD

    token = wintypes.HANDLE()
    if not advapi32.OpenProcessToken(
        kernel32.GetCurrentProcess(), TOKEN_QUERY, ctypes.byref(token)
    ):
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        needed = wintypes.DWORD(0)
        advapi32.GetTokenInformation(
            token, TOKEN_USER_CLASS, None, 0, ctypes.byref(needed)
        )
        if needed.value == 0:
            raise ctypes.WinError(ctypes.get_last_error())
        buffer = ctypes.create_string_buffer(needed.value)
        if not advapi32.GetTokenInformation(
            token, TOKEN_USER_CLASS, buffer, needed.value, ctypes.byref(needed)
        ):
            raise ctypes.WinError(ctypes.get_last_error())
        user_info = ctypes.cast(buffer, ctypes.POINTER(TOKEN_USER)).contents

        access = EXPLICIT_ACCESS_W()
        access.grfAccessPermissions = FILE_ALL_ACCESS
        access.grfAccessMode = GRANT_ACCESS
        access.grfInheritance = NO_INHERITANCE
        access.Trustee.pMultipleTrustee = None
        access.Trustee.MultipleTrusteeOperation = 0
        access.Trustee.TrusteeForm = TRUSTEE_IS_SID
        access.Trustee.TrusteeType = TRUSTEE_IS_USER
        access.Trustee.ptstrName = ctypes.c_void_p(user_info.User.Sid)

        new_acl = ctypes.c_void_p()
        acl_error = advapi32.SetEntriesInAclW(
            1, ctypes.byref(access), None, ctypes.byref(new_acl)
        )
        if acl_error != 0:
            raise ctypes.WinError(acl_error)
        try:
            security_error = advapi32.SetNamedSecurityInfoW(
                str(path),
                SE_FILE_OBJECT,
                DACL_SECURITY_INFORMATION | PROTECTED_DACL_SECURITY_INFORMATION,
                None,
                None,
                new_acl,
                None,
            )
            if security_error != 0:
                raise ctypes.WinError(security_error)
        finally:
            kernel32.LocalFree(new_acl)
    finally:
        kernel32.CloseHandle(token)


def save_auth_token_file(token: str) -> Path:
    """Write the bearer token to disk with restricted permissions.

    The function creates parent directories if they do not exist.
    It gives file access to the owner only.
    """
    path = get_auth_token_path()
    _write_restricted_text(path, token)
    return path


def cleanup_auth_token_file() -> None:
    """Delete the ephemeral auth token file from disk.

    The daemon calls this function during shutdown.
    """
    try:
        path = get_auth_token_path()
        if path.is_file():
            path.unlink()
    except OSError:
        pass


def validate_token(provided: str | None, expected: str) -> bool:
    """Validate a candidate token against the expected token.

    The function uses constant-time string comparison to prevent timing attacks.
    It returns false if the provided token is empty or does not match.
    """
    if not provided or not expected:
        return False
    return hmac.compare_digest(str(provided).strip(), str(expected).strip())


def get_or_create_token() -> str:
    """Return the active bearer token for this daemon session.

    The function checks the LEXICON_AUTH_TOKEN environment variable first.
    If the variable is unset, the function generates a new token.
    It saves the token to disk and returns the string.
    """
    env_token = os.environ.get("LEXICON_AUTH_TOKEN", "").strip()
    token = env_token if env_token else generate_token()
    save_auth_token_file(token)
    return token
