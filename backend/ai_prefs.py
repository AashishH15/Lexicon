"""Save the selected AI backend.

The backend can be Ollama, LM Studio, or the bundled model. The file also
stores the bundled model tier and the selected server models. The inference
module reads this file after the application restarts.
"""

import json
import os
import re
import tempfile
import threading

from model_manager import models_dir

PREFS_PATH = os.path.join(models_dir(), "ai_prefs.json")

# Synchronize preference reads and read-modify-write saves across threads.
_PREFS_LOCK = threading.RLock()

# Sentinel meaning "no explicit choice yet — auto-detect (prefer Ollama)."
DEFAULT_PREFS = {
    "backend": "auto",
    "model_key": "2b",
    "ollama_model": "",
    "lmstudio_model": "",
    "lmstudio_url": "",
    "lmstudio_api_key": "",
    "device": "gpu",
    "limit_vram_offload": True,
    "proofreading_language": "en-US",
}

_VALID_BACKENDS = ("auto", "ollama", "lmstudio", "bundled")
_VALID_KEYS = ("2b", "0.8b", "quality")
_VALID_DEVICES = ("cpu", "gpu")
_LANGUAGE_RE = re.compile(r"^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$")


def normalize_language(value) -> str:
    """Keep BCP 47-ish language tags, fall back to en-US otherwise."""
    text = value.strip() if isinstance(value, str) else ""
    if len(text) > 32 or not _LANGUAGE_RE.match(text):
        return DEFAULT_PREFS["proofreading_language"]
    return text


def default_device() -> str:
    """Default to 'gpu' if an NVIDIA GPU is detected via nvidia-smi, otherwise 'cpu'."""
    import shutil

    return "gpu" if shutil.which("nvidia-smi") else "cpu"


def load_prefs() -> dict:
    """Return the saved preference, falling back to defaults if missing/unreadable."""
    with _PREFS_LOCK:
        try:
            with open(PREFS_PATH, "r", encoding="utf-8") as fh:
                data = json.load(fh)
        except (OSError, json.JSONDecodeError):
            prefs = dict(DEFAULT_PREFS)
            prefs["device"] = default_device()
            return prefs
        backend = data.get("backend", DEFAULT_PREFS["backend"])
        model_key = data.get("model_key", DEFAULT_PREFS["model_key"])
        ollama_model = data.get("ollama_model", DEFAULT_PREFS["ollama_model"])
        lmstudio_model = data.get("lmstudio_model", DEFAULT_PREFS["lmstudio_model"])
        lmstudio_url = data.get("lmstudio_url", DEFAULT_PREFS["lmstudio_url"])
        lmstudio_api_key = data.get(
            "lmstudio_api_key",
            DEFAULT_PREFS["lmstudio_api_key"],
        )
        device = data.get("device")
        if device not in _VALID_DEVICES:
            device = default_device()
        limit_vram_offload = bool(
            data.get("limit_vram_offload", DEFAULT_PREFS["limit_vram_offload"])
        )
        if not isinstance(lmstudio_url, str):
            lmstudio_url = DEFAULT_PREFS["lmstudio_url"]
        if not isinstance(lmstudio_api_key, str):
            lmstudio_api_key = DEFAULT_PREFS["lmstudio_api_key"]
        if backend not in _VALID_BACKENDS:
            backend = DEFAULT_PREFS["backend"]
        if model_key not in _VALID_KEYS:
            model_key = DEFAULT_PREFS["model_key"]
        if device not in _VALID_DEVICES:
            device = DEFAULT_PREFS["device"]
        return {
            "backend": backend,
            "model_key": model_key,
            "ollama_model": ollama_model,
            "lmstudio_model": lmstudio_model,
            "lmstudio_url": lmstudio_url,
            "lmstudio_api_key": lmstudio_api_key,
            "device": device,
            "limit_vram_offload": limit_vram_offload,
            "proofreading_language": normalize_language(data.get("proofreading_language")),
        }


def save_prefs(
    backend: str,
    model_key: str,
    ollama_model: str = "",
    lmstudio_model: str = "",
    lmstudio_url: str = "",
    lmstudio_api_key: str | None = None,
    device: str | None = None,
    limit_vram_offload: bool | None = None,
    proofreading_language: str | None = None,
) -> dict:
    """Persist a choice. Unknown values are coerced to defaults."""
    with _PREFS_LOCK:
        if backend not in _VALID_BACKENDS:
            backend = DEFAULT_PREFS["backend"]
        if model_key not in _VALID_KEYS:
            model_key = DEFAULT_PREFS["model_key"]
        current = load_prefs()
        if lmstudio_api_key is None:
            lmstudio_api_key = current.get(
                "lmstudio_api_key",
                DEFAULT_PREFS["lmstudio_api_key"],
            )
        if not isinstance(lmstudio_api_key, str):
            lmstudio_api_key = DEFAULT_PREFS["lmstudio_api_key"]
        if device is None:
            device = current.get("device", DEFAULT_PREFS["device"])
        if device not in _VALID_DEVICES:
            device = DEFAULT_PREFS["device"]
        if limit_vram_offload is None:
            limit_vram_offload = current.get(
                "limit_vram_offload",
                DEFAULT_PREFS["limit_vram_offload"],
            )
        if proofreading_language is None:
            proofreading_language = current.get(
                "proofreading_language",
                DEFAULT_PREFS["proofreading_language"],
            )
        prefs = {
            "backend": backend,
            "model_key": model_key,
            "ollama_model": ollama_model,
            "lmstudio_model": lmstudio_model,
            "lmstudio_url": lmstudio_url,
            "lmstudio_api_key": lmstudio_api_key.strip(),
            "device": device,
            "limit_vram_offload": bool(limit_vram_offload),
            "proofreading_language": normalize_language(proofreading_language),
        }
        prefs_dir = os.path.dirname(os.path.abspath(PREFS_PATH))
        tmp_path = None
        try:
            os.makedirs(prefs_dir, exist_ok=True)
            fd, tmp_path = tempfile.mkstemp(
                prefix=".ai_prefs_",
                suffix=".tmp",
                dir=prefs_dir,
            )
            with os.fdopen(fd, "w", encoding="utf-8") as fh:
                json.dump(prefs, fh)
                fh.flush()
                os.fsync(fh.fileno())
            os.replace(tmp_path, PREFS_PATH)
            tmp_path = None
        except OSError:
            # Non-fatal: the in-memory choice still applies for this session.
            pass
        finally:
            if tmp_path and os.path.exists(tmp_path):
                try:
                    os.unlink(tmp_path)
                except OSError:
                    pass
        return prefs


def public_prefs(prefs: dict | None = None) -> dict:
    """Return preferences without exposing the LM Studio API token."""
    data = dict(prefs or load_prefs())
    api_key = data.pop("lmstudio_api_key", "")
    data["lmstudio_api_key_configured"] = bool(api_key)
    return data
