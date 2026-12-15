"""Standalone FastAPI launcher for Lexicon full-stack Playwright E2E tests.

Runs real backend auth, CORS, dictionary, preferences, and hardware caching
inside an isolated temp app-data directory while stubbing only heavy external
engines (LanguageTool Java subprocess and llama.cpp GGUF inference).
"""

import os
import sys
import tempfile
from pathlib import Path

E2E_MOCKS_DIR = Path(__file__).resolve().parent
BACKEND_DIR = E2E_MOCKS_DIR.parent.parent / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

# Isolate user prefs, dictionary, and auth token in a dedicated temp directory.
# The backend resolves its data paths from APPDATA on Windows but from
# Path.home() on Linux and macOS, and the auth token path uses
# XDG_RUNTIME_DIR on Linux. Each variable must point to the temp directory
# before the backend modules import, or the run writes to the real profile.
_isolated_dir = tempfile.mkdtemp(prefix="lexicon-e2e-appdata-")
for _name in (
    "APPDATA",
    "LOCALAPPDATA",
    "HOME",
    "USERPROFILE",
    "XDG_DATA_HOME",
    "XDG_CONFIG_HOME",
    "XDG_RUNTIME_DIR",
):
    os.environ[_name] = _isolated_dir

import inference  # noqa: E402
import languagetool  # noqa: E402
import model_manager  # noqa: E402

_loaded_state = {"loaded": False, "model_key": None, "device": None}


def _mock_check_text(text: str, language: str = "en-US", ignore_words=None) -> list[dict]:
    ignored = {str(w).strip().lower() for w in (ignore_words or [])}
    rules = [
        ("errror", "Spelling mistake found.", ["error"], "TYPOS"),
        ("teh", "Possible typo found.", ["the"], "TYPOS"),
        ("recieve", "Spelling mistake found.", ["receive"], "TYPOS"),
        ("They is", "Agreement error: use 'They are'.", ["They are"], "GRAMMAR"),
    ]
    matches = []
    lower_text = text.lower()
    for needle, msg, replacements, category in rules:
        if needle.lower() in ignored:
            continue
        start = 0
        while True:
            idx = lower_text.find(needle.lower(), start)
            if idx < 0:
                break
            matches.append(
                {
                    "offset": idx,
                    "length": len(needle),
                    "message": f"{msg} [{language}]",
                    "replacements": replacements,
                    "category": category,
                    "rule_id": f"E2E_{category}",
                }
            )
            start = idx + len(needle)
    return matches


class _MockFullstackBackend:
    name = "bundled"
    model_key = "2b"

    def is_available(self) -> bool:
        return True

    def complete(self, prompt: str, text: str, **_kwargs) -> str:
        lower = prompt.lower()
        if "express" in lower or '"tones"' in prompt or "json" in lower:
            return (
                '{"detectedLanguage":"Spanish","tones":{'
                '"auto":"Clear polished English sentence.",'
                '"professional":"Polished professional English output.",'
                '"casual":"Casual natural English output.",'
                '"friendly":"Warm friendly English output.",'
                '"formal":"Formal academic English output.",'
                '"concise":"Concise English output."}}'
            )
        if "clarity" in lower or "deep" in lower:
            return "No additional clarity issues found."
        return f"Polished: {text.strip()}"


def _mock_models_ready() -> dict[str, bool]:
    return {
        "2b": True,
        "0.8b": True,
        "quality": False,
        "legacy-2b": False,
        "legacy-0.8b": False,
    }


def _mock_load_bundled_model(model_key: str | None = None) -> dict:
    key = model_key or "2b"
    _loaded_state["loaded"] = True
    _loaded_state["model_key"] = key
    _loaded_state["device"] = "cpu"
    return dict(_loaded_state)


def _mock_unload_active_backend() -> None:
    _loaded_state["loaded"] = False
    _loaded_state["model_key"] = None
    _loaded_state["device"] = None


# /ai/status probes Ollama and LM Studio on localhost. Real probes make the
# result depend on the host machine and add seconds of connection-refused delay.
inference.OllamaBackend._chat_models = lambda self: []
inference.LMStudioBackend._models = lambda self: []
inference.LMStudioBackend.loaded_models = lambda self: []
inference.LMStudioBackend.server_reachable = lambda self: False
inference.LMStudioBackend.authentication_required = lambda self: False

languagetool.check_text = _mock_check_text
languagetool.close_tool = lambda: None
model_manager.models_ready = _mock_models_ready
model_manager.is_model_file_available = lambda key: key in ("2b", "0.8b")

_mock_backend = _MockFullstackBackend()
inference.get_backend = lambda *_args, **_kwargs: _mock_backend
inference.load_bundled_model = _mock_load_bundled_model
inference.unload_active_backend = _mock_unload_active_backend
inference.get_loaded_bundled_model_info = lambda: dict(_loaded_state)
inference.get_hardware_diagnostics = lambda: {
    "cpu": {
        "name": "E2E Virtual CPU",
        "arch": "x86_64",
        "features": ["x86_64", "AVX2"],
        "compatible": True,
    },
    "memory": {"ram_gb": 16.0, "vram_gb": 0.0},
    "gpu": {
        "count": 0,
        "name": None,
        "vendor": "None",
        "vram_gb": 0.0,
        "backend": "None",
        "device_id": 0,
        "cuda_available": False,
        "offload_supported": False,
        "engine_supported": False,
        "package_required": None,
        "available_packages": [],
    },
    "accelerators": {"dedicated": [], "integrated": [], "npu": []},
    "device": "cpu",
    "limit_vram_offload": True,
    "recommended_tier": {
        "key": "2b",
        "label": "Standard",
        "badge": "Recommended",
        "reason": "CPU mock tier",
    },
}

import main  # noqa: E402
import uvicorn  # noqa: E402

main.check_text = _mock_check_text
main.models_ready = _mock_models_ready
main.get_backend = inference.get_backend
main.load_bundled_model = _mock_load_bundled_model
main.unload_active_backend = _mock_unload_active_backend
main.get_loaded_bundled_model_info = inference.get_loaded_bundled_model_info
main.get_hardware_diagnostics = inference.get_hardware_diagnostics

if __name__ == "__main__":
    host = os.environ.get("LEXICON_HOST", "127.0.0.1")
    port = int(os.environ.get("LEXICON_PORT", "8000"))
    uvicorn.run(main.app, host=host, port=port, log_level="warning")
