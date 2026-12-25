"""Tests for pinned model revisions and SHA-256 verification."""

import hashlib
import os
import re
import sys
import time
from pathlib import Path
from types import SimpleNamespace

import pytest

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import inference  # noqa: E402
import model_manager  # noqa: E402
from model_manager import MODELS  # noqa: E402

# The Hugging Face API gave these values for each repository.
EXPECTED_PINS = {
    "2b": (
        "4168f45a16a1290d65a4ec0fa312ae917a4c15d6",
        "13c16f426047e2de38cd075bdade4a7bcbc8c774384876f677740cda65f8a983",
        3_013_027_808,
    ),
    "0.8b": (
        "5385560dd3e232bcc3577fd9442c332cad2facbd",
        "0dc7638539067268774c275a14a6ec9c7e01f7eeb2cff606c8590361fa527e4c",
        1_153_529_216,
    ),
    "quality": (
        "43f522df59109a037f64f1e29ab1eff5c00e8e1e",
        "322e194ff79741c7baa497c240f677f54b201b0efab44ca8e50f122b39123482",
        16_464_440_224,
    ),
    "legacy-2b": (
        "7d26695454df6de5fbcce2e58681e62dae06ce43",
        "57a1085840f497d764a7fc5d346922dbde961efb54cc792ea81d694fd846a1d8",
        1_396_198_496,
    ),
    "legacy-0.8b": (
        "f36b1ea49a332ede8fe5f389bbf5b3575ef71f48",
        "7182e2362766bb9569209bbc24cf1a4cdfbb8ab161babdb2080c84fa62c08c2f",
        835_325_024,
    ),
}


def test_every_model_has_a_well_formed_pin():
    assert set(MODELS) == set(EXPECTED_PINS)
    for key, spec in MODELS.items():
        assert re.fullmatch(r"[0-9a-f]{40}", spec.get("revision", "")), key
        assert re.fullmatch(r"[0-9a-f]{64}", spec.get("sha256", "")), key


@pytest.mark.parametrize("key", sorted(EXPECTED_PINS))
def test_model_pin_matches_published_artifact(key):
    spec = MODELS[key]
    assert (spec.get("revision"), spec.get("sha256"), spec["size"]) == EXPECTED_PINS[key]


@pytest.mark.parametrize("key", ["2b", "0.8b", "quality"])
def test_stream_download_requests_the_pinned_revision(key, tmp_path, monkeypatch):
    class StopDownload(Exception):
        pass

    urls = []

    def capture_url(url, **_kwargs):
        urls.append(url)
        raise StopDownload

    monkeypatch.setattr(model_manager, "models_dir", lambda: str(tmp_path))
    monkeypatch.setattr(model_manager, "_free_space", lambda _path: 10**12)
    monkeypatch.setattr(model_manager, "_parallel_chunk_download", capture_url)

    with pytest.raises(StopDownload):
        model_manager._stream_download(key)

    revision = EXPECTED_PINS[key][0]
    spec = MODELS[key]
    assert len(urls) == 1
    assert urls[0].endswith(f"/{spec['repo_id']}/resolve/{revision}/{spec['filename']}")


KEY = "0.8b"
LEGACY_KEY = "legacy-0.8b"
GOOD = b"GGUF" + b"g" * 4092
# Same size and same magic bytes as GOOD. Only the digest is different.
BAD = b"GGUF" + b"b" * 4092
LEGACY = b"GGUF" + b"l" * 2044
PART = len(GOOD) // 4


def digest_of(data):
    return hashlib.sha256(data).hexdigest()


class FakeHub:
    """Serve one payload with HTTP Range support and record each request."""

    def __init__(self, payload):
        self.payload = payload
        self.ranges = []
        self.on_request = None

    def get(self, _url, headers=None, **_kwargs):
        if self.on_request:
            self.on_request()
        requested = (headers or {}).get("Range", "")
        self.ranges.append(requested)
        if not requested:
            return FakeResponse(self.payload, 200)
        start, end = requested.removeprefix("bytes=").split("-")
        stop = int(end) + 1 if end else len(self.payload)
        return FakeResponse(self.payload[int(start) : stop], 206)


class FakeResponse:
    def __init__(self, body, status_code):
        self.body = body
        self.status_code = status_code

    def __enter__(self):
        return self

    def __exit__(self, *_args):
        return None

    def raise_for_status(self):
        return None

    def iter_content(self, chunk_size=1024):
        for index in range(0, len(self.body), chunk_size):
            yield self.body[index : index + chunk_size]


@pytest.fixture
def store(tmp_path, monkeypatch):
    """Give one tier small pinned artifacts and an empty models folder."""
    primary_spec = {**MODELS[KEY], "sha256": digest_of(GOOD), "size": len(GOOD)}
    legacy_spec = {**MODELS[LEGACY_KEY], "sha256": digest_of(LEGACY), "size": len(LEGACY)}
    monkeypatch.setitem(MODELS, KEY, primary_spec)
    monkeypatch.setitem(MODELS, LEGACY_KEY, legacy_spec)
    monkeypatch.setitem(
        model_manager.MODEL_STATUS,
        KEY,
        {"state": "idle", "bytes_done": 0, "bytes_total": 0, "error": None},
    )
    monkeypatch.setattr(model_manager, "_DIGEST_RESULTS", {}, raising=False)
    monkeypatch.setattr(model_manager, "models_dir", lambda: str(tmp_path))
    monkeypatch.setattr(model_manager, "_free_space", lambda _path: 10**12)

    primary = tmp_path / primary_spec["filename"]
    staged = Path(f"{primary}.{primary_spec['revision'][:12]}.partial")
    yield SimpleNamespace(
        folder=tmp_path,
        primary=primary,
        legacy=tmp_path / legacy_spec["filename"],
        staged=staged,
        part=lambda index: Path(f"{staged}.part_{index}"),
    )
    with model_manager._CANCEL_LOCK:
        model_manager._CANCELLED_KEYS.discard(KEY)


@pytest.fixture
def hub(monkeypatch):
    fake = FakeHub(GOOD)
    monkeypatch.setattr(model_manager.requests, "get", fake.get)
    return fake


@pytest.fixture
def llama_paths(monkeypatch):
    """Install a fake llama_cpp module and record each model path it opens."""
    opened = []

    class FakeLlama:
        chat_handler = None
        chat_format = "chatml"
        _chat_handlers = {}
        ctx = None

        def __init__(self, model_path, **_kwargs):
            opened.append(model_path)

        def __call__(self, *_args, **_kwargs):
            return {"choices": [{"text": "Hello"}]}

    monkeypatch.setitem(sys.modules, "llama_cpp", SimpleNamespace(Llama=FakeLlama))
    return opened


@pytest.fixture
def hash_count(monkeypatch):
    """Count the SHA-256 passes that start during a test."""
    real = hashlib.sha256
    started = []

    def counting(*args, **kwargs):
        started.append(1)
        return real(*args, **kwargs)

    monkeypatch.setattr(hashlib, "sha256", counting)
    return started


def write_aged(path, data):
    """Write a file with an old time.

    A file system clock can give two fast writes the same time. An old time makes
    sure that a later file has a different identity.
    """
    path.write_bytes(data)
    os.utime(path, ns=(1_000_000_000, 1_000_000_000))


def leftovers(folder, *expected):
    return sorted(set(os.listdir(folder)) - {path.name for path in expected})


def test_download_with_matching_digest_is_installed(store, hub, llama_paths, hash_count):
    result = model_manager.download_model(KEY)

    assert result["state"] == "ready"
    assert store.primary.read_bytes() == GOOD
    assert leftovers(store.folder, store.primary) == []
    assert llama_paths == [str(store.primary)]
    # The rename to the final path must not cause a second pass.
    assert len(hash_count) == 1


def test_download_with_wrong_digest_is_deleted_before_it_is_opened(
    store, hub, llama_paths, monkeypatch
):
    hub.payload = BAD
    store.legacy.write_bytes(LEGACY)
    run_checks = []
    monkeypatch.setattr(model_manager, "verify_model_runs", lambda key: run_checks.append(key))

    with pytest.raises(RuntimeError, match="integrity check"):
        model_manager.download_model(KEY)

    assert leftovers(store.folder, store.legacy) == []
    assert store.legacy.read_bytes() == LEGACY
    assert run_checks == []
    assert llama_paths == []
    status = model_manager.model_state(KEY)
    assert status["state"] == "error"
    assert "integrity check" in status["error"]
    assert str(store.folder) not in status["error"]


def test_resumed_download_with_corrupt_part_is_rejected_then_restarts(store, hub, llama_paths):
    store.part(0).write_bytes(BAD[:PART])

    with pytest.raises(RuntimeError, match="integrity check"):
        model_manager.download_model(KEY)

    assert f"bytes=0-{PART - 1}" not in hub.ranges
    assert leftovers(store.folder) == []
    assert llama_paths == []

    hub.ranges.clear()
    # Let the file system clock advance past the time of the rejected file.
    time.sleep(0.05)
    assert model_manager.download_model(KEY)["state"] == "ready"
    assert f"bytes=0-{PART - 1}" in hub.ranges
    assert store.primary.read_bytes() == GOOD


def test_resumed_download_keeps_completed_parts(store, hub, llama_paths):
    half = PART // 2
    store.part(0).write_bytes(GOOD[:PART])
    store.part(1).write_bytes(GOOD[PART : PART + half])

    assert model_manager.download_model(KEY)["state"] == "ready"

    assert f"bytes=0-{PART - 1}" not in hub.ranges
    assert f"bytes={PART + half}-{2 * PART - 1}" in hub.ranges
    assert store.primary.read_bytes() == GOOD


def test_complete_staged_file_is_installed_without_a_download(
    store, hub, llama_paths, monkeypatch
):
    store.staged.write_bytes(GOOD)
    monkeypatch.setattr(model_manager, "_free_space", lambda _path: 0)

    assert model_manager.download_model(KEY)["state"] == "ready"

    assert hub.ranges == []
    assert store.primary.read_bytes() == GOOD
    assert leftovers(store.folder, store.primary) == []


def write_stale_partials(store):
    """Create leftovers from older app versions, revisions, and interrupted runs."""
    stale = [
        Path(f"{store.primary}.tmp"),
        Path(f"{store.primary}.part_0"),
        Path(f"{store.primary}.part_17"),
        Path(f"{store.primary}.{'a' * 12}.partial"),
        Path(f"{store.primary}.{'a' * 12}.partial.part_2"),
        Path(f"{store.primary}.{'a' * 12}.partial.tmp"),
        Path(f"{store.legacy}.part_1"),
        Path(f"{store.legacy}.tmp"),
        Path(f"{store.staged}.tmp"),
    ]
    for path in stale:
        path.write_bytes(BAD[:PART])
    unrelated = [
        store.folder / "ai_prefs.json",
        store.folder / "other.gguf.part_0",
        Path(f"{store.primary}.bak"),
    ]
    for path in unrelated:
        path.write_bytes(b"keep")
    return stale, unrelated


def test_new_download_removes_stale_partials_and_never_reuses_them(store, hub, llama_paths):
    _stale, unrelated = write_stale_partials(store)

    assert model_manager.download_model(KEY)["state"] == "ready"

    assert f"bytes=0-{PART - 1}" in hub.ranges
    assert store.primary.read_bytes() == GOOD
    assert leftovers(store.folder, store.primary, *unrelated) == []
    assert all(path.read_bytes() == b"keep" for path in unrelated)


def test_stale_partials_are_removed_before_the_disk_space_check(store, hub, monkeypatch):
    stale, _unrelated = write_stale_partials(store)
    remaining = []

    def no_space(_path):
        remaining.extend(path for path in stale if path.exists())
        return 0

    monkeypatch.setattr(model_manager, "_free_space", no_space)

    with pytest.raises(RuntimeError, match="Not enough free disk space"):
        model_manager.download_model(KEY)

    assert remaining == []
    assert hub.ranges == []
    status = model_manager.model_state(KEY)
    assert status["state"] == "error"
    assert status["error"] == "Not enough free disk space to download the model."


def test_delete_model_removes_partials_from_every_revision(store):
    _stale, unrelated = write_stale_partials(store)
    store.primary.write_bytes(GOOD)
    store.legacy.write_bytes(LEGACY)
    store.staged.write_bytes(GOOD)
    store.part(3).write_bytes(GOOD[:10])

    model_manager.delete_model(KEY)

    assert leftovers(store.folder, *unrelated) == []


def test_installed_file_with_matching_digest_is_kept(store, hub):
    store.primary.write_bytes(GOOD)
    store.legacy.write_bytes(LEGACY)

    result = model_manager.download_model(KEY)

    assert result["state"] == "ready"
    assert hub.ranges == []
    assert leftovers(store.folder, store.primary) == []


def test_installed_file_with_wrong_digest_is_replaced(store, hub, llama_paths):
    write_aged(store.primary, BAD)
    store.legacy.write_bytes(LEGACY)
    legacy_during_download = []
    hub.on_request = lambda: legacy_during_download.append(store.legacy.exists())

    result = model_manager.download_model(KEY)

    assert result["state"] == "ready"
    assert legacy_during_download and all(legacy_during_download)
    assert store.primary.read_bytes() == GOOD
    assert leftovers(store.folder, store.primary) == []


def test_wrong_installed_file_and_wrong_download_keep_the_legacy_file(store, hub, llama_paths):
    store.primary.write_bytes(BAD)
    store.legacy.write_bytes(LEGACY)
    hub.payload = BAD

    with pytest.raises(RuntimeError, match="integrity check"):
        model_manager.download_model(KEY)

    assert leftovers(store.folder, store.legacy) == []
    assert llama_paths == []


def test_read_error_during_the_check_does_not_delete_the_installed_file(
    store, hub, monkeypatch
):
    store.primary.write_bytes(GOOD)

    def unreadable(*_args, **_kwargs):
        raise PermissionError("file is locked")

    monkeypatch.setattr(model_manager, "_matches_pinned_digest", unreadable, raising=False)

    with pytest.raises(RuntimeError):
        model_manager.download_model(KEY)

    assert store.primary.read_bytes() == GOOD
    assert hub.ranges == []
    assert model_manager.model_state(KEY)["state"] == "error"


def test_cancel_during_the_check_does_not_install_the_file(store, hub, llama_paths, monkeypatch):
    real = hashlib.sha256

    class CancellingHash:
        def __init__(self):
            self._digest = real()

        def update(self, chunk):
            self._digest.update(chunk)
            model_manager.cancel_download(KEY)

        def hexdigest(self):
            return self._digest.hexdigest()

    monkeypatch.setattr(hashlib, "sha256", CancellingHash)

    assert model_manager.download_model(KEY)["state"] == "cancelled"
    assert leftovers(store.folder, store.staged) == []
    assert llama_paths == []


@pytest.mark.parametrize("pinned", ["", None, "abc123", "z" * 64])
def test_download_without_a_valid_pinned_digest_is_rejected(
    pinned, store, hub, llama_paths, monkeypatch
):
    monkeypatch.setitem(MODELS, KEY, {**MODELS[KEY], "sha256": pinned})

    with pytest.raises(RuntimeError, match="integrity check"):
        model_manager.download_model(KEY)

    assert leftovers(store.folder) == []
    assert llama_paths == []


def test_digest_result_is_reused_until_the_file_changes(store, hash_count):
    spec = MODELS[KEY]
    # These times are one NTFS tick apart. A float cannot represent the difference.
    first_ns = 1_766_700_000_123_456_700
    second_ns = first_ns + 100
    assert first_ns / 1e9 == second_ns / 1e9

    store.primary.write_bytes(GOOD)
    os.utime(store.primary, ns=(first_ns, first_ns))
    assert model_manager._matches_pinned_digest(str(store.primary), spec) is True
    assert model_manager._matches_pinned_digest(str(store.primary), spec) is True
    assert len(hash_count) == 1

    store.primary.write_bytes(BAD)
    os.utime(store.primary, ns=(second_ns, second_ns))
    assert model_manager._matches_pinned_digest(str(store.primary), spec) is False
    assert model_manager._matches_pinned_digest(str(store.primary), spec) is False
    assert len(hash_count) == 2

    store.primary.write_bytes(GOOD)
    os.utime(store.primary, ns=(second_ns + 100, second_ns + 100))
    assert model_manager._matches_pinned_digest(str(store.primary), spec) is True
    assert len(hash_count) == 3


def test_files_without_an_inode_number_do_not_share_a_result(store, monkeypatch):
    spec = MODELS[KEY]
    good, bad = store.folder / "good.gguf", store.folder / "bad.gguf"
    good.write_bytes(GOOD)
    bad.write_bytes(BAD)
    real_stat = os.stat

    def stat_without_inode(path, *args, **kwargs):
        result = real_stat(path, *args, **kwargs)
        if str(path) not in (str(good), str(bad)):
            return result
        return SimpleNamespace(
            st_dev=result.st_dev, st_ino=0, st_size=result.st_size, st_mtime_ns=1
        )

    monkeypatch.setattr(os, "stat", stat_without_inode)

    assert model_manager._matches_pinned_digest(str(good), spec) is True
    assert model_manager._matches_pinned_digest(str(bad), spec) is False
    assert model_manager._matches_pinned_digest(str(good), spec) is True


def test_file_that_changes_during_the_check_is_not_accepted(store, monkeypatch):
    store.primary.write_bytes(GOOD)
    real = hashlib.sha256

    class ChangingHash:
        def __init__(self):
            self._digest = real()

        def update(self, chunk):
            self._digest.update(chunk)
            os.utime(store.primary, ns=(1_000_000_000, 1_000_000_000))

        def hexdigest(self):
            return self._digest.hexdigest()

    monkeypatch.setattr(hashlib, "sha256", ChangingHash)

    with pytest.raises(OSError, match="changed"):
        model_manager._matches_pinned_digest(str(store.primary), MODELS[KEY])
    assert model_manager._DIGEST_RESULTS == {}


@pytest.fixture
def bundled(store, llama_paths, monkeypatch):
    """Build bundled backends that use the small artifacts and the fake engine."""
    monkeypatch.setattr(
        inference, "load_prefs", lambda: {"device": "cpu", "limit_vram_offload": True}
    )
    inference.unload_active_backend()
    yield lambda: inference.BundledBackend(model_key=KEY)
    inference.unload_active_backend()


def test_verify_model_runs_rejects_wrong_digest_and_keeps_resident_model(
    store, llama_paths, monkeypatch
):
    store.primary.write_bytes(BAD)
    resident = object()
    monkeypatch.setitem(inference._CACHED_BUNDLED_LLM, "llm", resident)
    unloads = []
    monkeypatch.setattr(inference, "unload_active_backend", lambda: unloads.append(1))

    assert model_manager.verify_model_runs(KEY) is False

    assert llama_paths == []
    assert unloads == []
    assert inference._CACHED_BUNDLED_LLM["llm"] is resident
    assert store.primary.read_bytes() == BAD


def test_verify_model_runs_opens_a_matching_file(store, llama_paths):
    store.primary.write_bytes(GOOD)

    assert model_manager.verify_model_runs(KEY) is True
    assert llama_paths == [str(store.primary)]


@pytest.mark.parametrize(
    ("content", "expected"), [(GOOD, True), (BAD, False)], ids=["match", "mismatch"]
)
def test_verify_model_runs_checks_the_digest_without_llama_cpp(
    content, expected, store, monkeypatch
):
    monkeypatch.setitem(sys.modules, "llama_cpp", None)
    store.primary.write_bytes(content)

    assert model_manager.verify_model_runs(KEY) is expected


def test_cleanup_keeps_legacy_file_when_primary_digest_is_wrong(store, llama_paths):
    store.primary.write_bytes(BAD)
    store.legacy.write_bytes(LEGACY)

    result = model_manager.cleanup_legacy_model(KEY)

    assert result["cleaned"] is False
    assert store.legacy.read_bytes() == LEGACY
    assert llama_paths == []


def test_bundled_backend_rejects_wrong_digest_before_it_opens_the_file(
    store, bundled, llama_paths
):
    store.primary.write_bytes(BAD)

    with pytest.raises(inference.InferenceUnavailable, match="integrity check"):
        bundled()._ensure_loaded()

    assert llama_paths == []
    assert store.primary.read_bytes() == BAD
    assert inference._CACHED_BUNDLED_LLM["llm"] is None


def test_bundled_backend_reuses_the_result_until_the_file_is_replaced(
    store, bundled, llama_paths, hash_count
):
    store.primary.write_bytes(GOOD)
    bundled()._ensure_loaded()
    inference.unload_active_backend()
    bundled()._ensure_loaded()
    inference.unload_active_backend()
    assert llama_paths == [str(store.primary)] * 2
    assert len(hash_count) == 1

    replacement = store.folder / "replacement"
    replacement.write_bytes(BAD)
    os.replace(replacement, store.primary)

    with pytest.raises(inference.InferenceUnavailable, match="integrity check"):
        bundled()._ensure_loaded()
    assert len(llama_paths) == 2
    assert len(hash_count) == 2


def test_bundled_backend_checks_the_legacy_file_against_its_own_pin(
    store, bundled, llama_paths
):
    write_aged(store.legacy, LEGACY)
    bundled()._ensure_loaded()
    assert llama_paths == [str(store.legacy)]
    inference.unload_active_backend()

    store.legacy.write_bytes(LEGACY[:-1] + b"x")
    with pytest.raises(inference.InferenceUnavailable, match="integrity check"):
        bundled()._ensure_loaded()
    assert len(llama_paths) == 1


@pytest.mark.parametrize("content", [BAD, GOOD[:-1]], ids=["wrong-digest", "wrong-size"])
def test_rejected_file_counts_as_not_installed(content, store, bundled, llama_paths):
    store.primary.write_bytes(content)
    model_manager.MODEL_STATUS[KEY].update(state="ready", bytes_done=4096, bytes_total=4096)
    assert model_manager.models_ready()[KEY] is True

    with pytest.raises(inference.InferenceUnavailable, match="integrity check"):
        bundled()._ensure_loaded()

    assert model_manager.models_ready()[KEY] is False
    status = model_manager.model_state(KEY)
    assert (status["state"], status["bytes_done"], status["bytes_total"]) == ("idle", 0, 0)
    assert store.primary.exists()

    store.legacy.write_bytes(LEGACY)
    assert model_manager.models_ready()[KEY] is True
    bundled()._ensure_loaded()
    assert llama_paths == [str(store.legacy)]


def test_download_replaces_a_file_that_was_rejected_at_load(store, hub, bundled, llama_paths):
    write_aged(store.primary, BAD)
    with pytest.raises(inference.InferenceUnavailable):
        bundled()._ensure_loaded()

    assert model_manager.download_model(KEY)["state"] == "ready"

    assert store.primary.read_bytes() == GOOD
    bundled()._ensure_loaded()
    assert llama_paths == [str(store.primary)] * 2


def test_retry_without_mmap_checks_the_file_again(store, bundled, monkeypatch):
    write_aged(store.primary, GOOD)
    attempts = []

    def failing_llama(use_mmap, **_kwargs):
        attempts.append(use_mmap)
        store.primary.write_bytes(BAD)
        raise ValueError("mmap failed")

    monkeypatch.setitem(sys.modules, "llama_cpp", SimpleNamespace(Llama=failing_llama))

    with pytest.raises(inference.InferenceUnavailable, match="integrity check"):
        bundled()._ensure_loaded()
    assert attempts == [True]


def test_status_probes_do_not_start_a_digest_check(store, bundled, hash_count):
    store.primary.write_bytes(BAD)

    model_manager.models_ready()
    model_manager.model_state(KEY)
    model_manager.get_upgrade_info(KEY)
    bundled().available()

    assert hash_count == []


def test_verify_model_file_rejects_unknown_and_missing_files(store):
    unknown = store.folder / "unknown.gguf"
    unknown.write_bytes(GOOD)

    assert model_manager.verify_model_file(str(unknown)) is False
    assert model_manager.verify_model_file(str(store.primary)) is False
