"""Atomicity and concurrency tests for ai_prefs."""

import json
import os
import sys
import threading
import time
from pathlib import Path
from unittest.mock import patch

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import ai_prefs  # noqa: E402


def test_save_prefs_atomic_never_exposes_empty_or_partial_file(tmp_path, monkeypatch):
    prefs_file = tmp_path / "ai_prefs.json"
    monkeypatch.setattr(ai_prefs, "PREFS_PATH", str(prefs_file))

    ai_prefs.save_prefs(
        "lmstudio",
        "quality",
        lmstudio_url="http://localhost:1234",
        lmstudio_api_key="sk-secret-123",
        device="cpu",
        proofreading_language="es",
    )

    observed_during_dump = {}
    orig_dump = ai_prefs.json.dump

    def inspected_dump(obj, fp, *args, **kwargs):
        if obj.get("backend") == "ollama":
            raw = prefs_file.read_text(encoding="utf-8")
            observed_during_dump["raw"] = raw
            observed_during_dump["parsed"] = json.loads(raw)
        return orig_dump(obj, fp, *args, **kwargs)

    with patch.object(ai_prefs.json, "dump", side_effect=inspected_dump):
        ai_prefs.save_prefs("ollama", "2b")

    assert observed_during_dump["parsed"]["backend"] == "lmstudio"
    assert observed_during_dump["parsed"]["lmstudio_api_key"] == "sk-secret-123"
    assert ai_prefs.load_prefs()["backend"] == "ollama"
    leftovers = [p for p in tmp_path.iterdir() if p.name != "ai_prefs.json"]
    assert leftovers == []


def test_save_prefs_preserves_existing_file_and_cleans_temp_on_replace_failure(
    tmp_path, monkeypatch
):
    prefs_file = tmp_path / "ai_prefs.json"
    monkeypatch.setattr(ai_prefs, "PREFS_PATH", str(prefs_file))

    ai_prefs.save_prefs(
        "lmstudio",
        "quality",
        lmstudio_api_key="sk-secret-123",
        device="cpu",
        proofreading_language="es",
    )

    with patch.object(ai_prefs.os, "replace", side_effect=PermissionError("locked")):
        ai_prefs.save_prefs("ollama", "2b")

    current = ai_prefs.load_prefs()
    assert current["backend"] == "lmstudio"
    assert current["lmstudio_api_key"] == "sk-secret-123"
    assert current["proofreading_language"] == "es"
    leftovers = [p for p in tmp_path.iterdir() if p.name != "ai_prefs.json"]
    assert leftovers == []


def test_save_prefs_concurrent_updates_are_serialized_without_lost_fields(
    tmp_path, monkeypatch
):
    prefs_file = tmp_path / "ai_prefs.json"
    monkeypatch.setattr(ai_prefs, "PREFS_PATH", str(prefs_file))

    ai_prefs.save_prefs(
        "lmstudio",
        "quality",
        lmstudio_api_key="sk-secret-123",
        device="cpu",
        proofreading_language="es",
    )

    t1_in_load = threading.Event()
    orig_load = ai_prefs.load_prefs

    def delayed_first_load():
        data = orig_load()
        if not t1_in_load.is_set():
            t1_in_load.set()
            time.sleep(0.08)
        return data

    with patch.object(ai_prefs, "load_prefs", side_effect=delayed_first_load):
        t1 = threading.Thread(
            target=lambda: ai_prefs.save_prefs("lmstudio", "quality", device="gpu")
        )
        t1.start()
        assert t1_in_load.wait(timeout=2.0)

        t2 = threading.Thread(
            target=lambda: ai_prefs.save_prefs(
                "lmstudio", "quality", proofreading_language="fr"
            )
        )
        t2.start()
        t1.join(timeout=3.0)
        t2.join(timeout=3.0)

    final = ai_prefs.load_prefs()
    assert final["device"] == "gpu"
    assert final["proofreading_language"] == "fr"
    assert final["lmstudio_api_key"] == "sk-secret-123"


def test_save_prefs_works_when_parent_directory_missing(tmp_path, monkeypatch):
    nested_file = tmp_path / "missing_dir" / "ai_prefs.json"
    monkeypatch.setattr(ai_prefs, "PREFS_PATH", str(nested_file))

    saved = ai_prefs.save_prefs("bundled", "2b", device="cpu", proofreading_language="de")
    assert os.path.isfile(nested_file)
    assert ai_prefs.load_prefs() == saved
