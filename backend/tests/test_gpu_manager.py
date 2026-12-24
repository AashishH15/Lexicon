import hashlib
import io
import os
import shutil
import sys
import threading
import time
import zipfile
from pathlib import Path
from unittest.mock import patch

import pytest

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import gpu_manager  # noqa: E402


def create_dummy_whl_bytes(files: dict[str, bytes]) -> bytes:
    """Helper to create an in-memory zip/whl archive for testing."""
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for arcname, content in files.items():
            zf.writestr(arcname, content)
    return buf.getvalue()


def create_dummy_package(base_dir: Path, package_id: str) -> Path:
    """Create minimal fake library files matching gpu_manager requirements."""
    pkg_dir = base_dir / package_id
    pkg_dir.mkdir(parents=True, exist_ok=True)
    for lib_name in gpu_manager.PACKAGE_REGISTRY[package_id]["required_dlls"]:
        (pkg_dir / lib_name).write_bytes(b"dummy")
    return pkg_dir


def set_windows_package_sha(monkeypatch, package_id: str, digest: str) -> None:
    """Replace the Windows x64 digest in the test registry."""
    platform_specs = gpu_manager.PACKAGE_REGISTRY[package_id]["platforms"]["win32"]
    variant = dict(platform_specs["amd64"])
    variant["sha256"] = digest
    monkeypatch.setitem(platform_specs, "amd64", variant)


def test_get_backends_dir_respects_env_override(tmp_path):
    custom = tmp_path / "custom_backends"
    with patch.dict(os.environ, {"LEXICON_BACKENDS_DIR": str(custom)}):
        resolved = gpu_manager.get_backends_dir()
        assert resolved == custom
        assert resolved.is_dir()


def test_package_installed_detection(tmp_path):
    with patch.dict(os.environ, {"LEXICON_BACKENDS_DIR": str(tmp_path)}):
        assert gpu_manager.is_package_installed("cuda") is False

        cuda_dir = tmp_path / "cuda"
        cuda_dir.mkdir(parents=True, exist_ok=True)
        # Missing required libraries
        assert gpu_manager.is_package_installed("cuda") is False

        create_dummy_package(tmp_path, "cuda")
        assert gpu_manager.is_package_installed("cuda") is True


def test_resolve_best_backend_path(tmp_path):
    with patch.dict(os.environ, {"LEXICON_BACKENDS_DIR": str(tmp_path)}):
        # No packages installed
        assert gpu_manager.resolve_best_backend_path(has_nvidia=True) is None

        # Install vulkan
        vulkan_dir = create_dummy_package(tmp_path, "vulkan")

        # For non-NVIDIA or when CUDA not present, Vulkan is best
        assert gpu_manager.resolve_best_backend_path(has_nvidia=False) == vulkan_dir

        # Install CUDA
        cuda_dir = create_dummy_package(tmp_path, "cuda")

        # When NVIDIA is present, CUDA takes priority over Vulkan
        assert gpu_manager.resolve_best_backend_path(has_nvidia=True) == cuda_dir
        # For non-NVIDIA, Vulkan is chosen even if CUDA folder exists
        assert gpu_manager.resolve_best_backend_path(has_nvidia=False) == vulkan_dir


def test_configure_engine_library_path(tmp_path):
    with patch.dict(os.environ, {"LEXICON_BACKENDS_DIR": str(tmp_path)}):
        cuda_dir = create_dummy_package(tmp_path, "cuda")

        with patch.dict(os.environ, {}, clear=False):
            configured = gpu_manager.configure_engine_library_path(has_nvidia=True)
            assert configured == cuda_dir
            assert os.environ.get("LLAMA_CPP_LIB_PATH") == str(cuda_dir)


def test_get_available_packages_for_hardware():
    # macOS Apple Silicon
    with patch("sys.platform", "darwin"), patch("platform.machine", return_value="arm64"):
        pkgs = gpu_manager.get_available_packages(
            accelerators={"dedicated": [], "integrated": [], "npu": []},
            nv_info={"cuda_available": False, "name": None},
        )
        # Metal is native, no extra package download required
        assert pkgs == []

    # Windows with NVIDIA GPU
    with patch("sys.platform", "win32"), patch("platform.machine", return_value="AMD64"):
        pkgs = gpu_manager.get_available_packages(
            accelerators={
                "dedicated": [{"name": "NVIDIA GeForce RTX 4070", "vendor": "NVIDIA"}],
                "integrated": [],
                "npu": [],
            },
            nv_info={"cuda_available": True, "name": "NVIDIA GeForce RTX 4070"},
        )
        pkg_ids = [p["id"] for p in pkgs]
        assert "cuda" in pkg_ids
        assert "vulkan" in pkg_ids
        cuda_pkg = next(p for p in pkgs if p["id"] == "cuda")
        assert cuda_pkg["recommended"] is True
        assert cuda_pkg["url"].endswith("win_amd64.whl")
        assert "platforms" not in cuda_pkg

    # Windows with AMD GPU only
    with patch("sys.platform", "win32"), patch("platform.machine", return_value="AMD64"):
        pkgs = gpu_manager.get_available_packages(
            accelerators={
                "dedicated": [{"name": "AMD Radeon RX 7800 XT", "vendor": "AMD"}],
                "integrated": [],
                "npu": [],
            },
            nv_info={"cuda_available": False, "name": None},
        )
        pkg_ids = [p["id"] for p in pkgs]
        assert "vulkan" in pkg_ids
        assert "cuda" not in pkg_ids
        vulkan_pkg = next(p for p in pkgs if p["id"] == "vulkan")
        assert vulkan_pkg["recommended"] is True


@pytest.mark.parametrize(
    ("platform_name", "machine"),
    [
        ("linux", "x86_64"),
        ("linux", "aarch64"),
        ("darwin", "x86_64"),
        ("win32", "ARM64"),
        ("freebsd", "amd64"),
    ],
)
def test_get_available_packages_rejects_unsupported_platforms(
    platform_name, machine
):
    accelerators = {
        "dedicated": [{"name": "NVIDIA GeForce RTX 4070", "vendor": "NVIDIA"}],
        "integrated": [],
        "npu": [],
    }
    with (
        patch("sys.platform", platform_name),
        patch("platform.machine", return_value=machine),
    ):
        pkgs = gpu_manager.get_available_packages(
            accelerators=accelerators,
            nv_info={"cuda_available": True, "name": "NVIDIA GeForce RTX 4070"},
        )

    assert pkgs == []


@pytest.mark.parametrize(
    ("platform_name", "machine"),
    [("linux", "x86_64"), ("win32", "ARM64")],
)
def test_download_package_rejects_unsupported_platform(platform_name, machine):
    gpu_manager.PACKAGE_STATUS.clear()
    try:
        with (
            patch("sys.platform", platform_name),
            patch("platform.machine", return_value=machine),
            patch("urllib.request.urlopen") as urlopen_mock,
        ):
            with pytest.raises(ValueError, match="not supported on this platform"):
                gpu_manager.download_and_install_package("vulkan")
        urlopen_mock.assert_not_called()
        assert gpu_manager.PACKAGE_STATUS == {}
    finally:
        gpu_manager.PACKAGE_STATUS.clear()


def test_extract_whl_libraries(tmp_path):
    dest = tmp_path / "extracted"
    dest.mkdir()

    whl_content = create_dummy_whl_bytes({
        "llama_cpp/lib/llama.dll": b"llama binary",
        "llama_cpp/lib/ggml-cuda.dll": b"cuda binary",
        "llama_cpp/lib/cublas64_12.dll": b"cublas binary",
        "llama_cpp/__init__.py": b"# init",
        "llama_cpp-0.3.34.dist-info/METADATA": b"metadata",
    })

    archive_path = tmp_path / "test.whl"
    archive_path.write_bytes(whl_content)

    extracted_count = gpu_manager._extract_whl_libraries(archive_path, dest)
    assert extracted_count == 3
    assert (dest / "llama.dll").read_bytes() == b"llama binary"
    assert (dest / "ggml-cuda.dll").read_bytes() == b"cuda binary"
    assert (dest / "cublas64_12.dll").read_bytes() == b"cublas binary"
    assert not (dest / "__init__.py").exists()


def test_download_package_cancellation(tmp_path):
    with patch.dict(os.environ, {"LEXICON_BACKENDS_DIR": str(tmp_path)}):
        gpu_manager.cancel_package_download("cuda")
        # Trigger cancelled state
        gpu_manager._CANCELLED_PACKAGES.add("cuda")
        assert gpu_manager._is_cancelled("cuda") is True

        gpu_manager.reset_cancellation("cuda")
        assert gpu_manager._is_cancelled("cuda") is False


def test_uninstall_package(tmp_path):
    with patch.dict(os.environ, {"LEXICON_BACKENDS_DIR": str(tmp_path)}):
        target = create_dummy_package(tmp_path, "cuda")

        assert gpu_manager.is_package_installed("cuda") is True
        result = gpu_manager.uninstall_package("cuda")
        assert result is True
        assert not target.exists()
        assert gpu_manager.is_package_installed("cuda") is False


def test_preferred_backend_activation(tmp_path):
    with patch.dict(os.environ, {"LEXICON_BACKENDS_DIR": str(tmp_path)}):
        cuda_dir = create_dummy_package(tmp_path, "cuda")
        vulkan_dir = create_dummy_package(tmp_path, "vulkan")

        # Default on NVIDIA is CUDA
        assert gpu_manager.resolve_best_backend_path(has_nvidia=True) == cuda_dir

        # Switch preferred to Vulkan
        gpu_manager.set_preferred_backend("vulkan")
        assert gpu_manager.resolve_best_backend_path(has_nvidia=True) == vulkan_dir

        # Switch preferred back to CUDA
        gpu_manager.set_preferred_backend("cuda")
        assert gpu_manager.resolve_best_backend_path(has_nvidia=True) == cuda_dir

        # Reset
        gpu_manager.set_preferred_backend(None)


def test_uninstall_package_locked_file_fallback(tmp_path):
    with patch.dict(os.environ, {"LEXICON_BACKENDS_DIR": str(tmp_path)}):
        target = create_dummy_package(tmp_path, "cuda")

        orig_rmtree = shutil.rmtree
        attempts = 0

        def failing_rmtree(path, *args, **kwargs):
            nonlocal attempts
            attempts += 1
            if str(path) == str(target):
                raise PermissionError("Locked by process")
            return orig_rmtree(path, *args, **kwargs)

        with patch("shutil.rmtree", side_effect=failing_rmtree):
            result = gpu_manager.uninstall_package("cuda")

        assert result is True
        assert not target.exists()
        assert gpu_manager.is_package_installed("cuda") is False


def test_active_package_download():
    gpu_manager.PACKAGE_STATUS.clear()
    assert gpu_manager.active_package_download() is None

    gpu_manager.PACKAGE_STATUS["cuda"] = {
        "package": "cuda",
        "state": "downloading",
        "bytes_done": 12345,
        "bytes_total": 536551897,
        "progress_pct": 2.3,
        "speed_mbps": 12.5,
        "error": None,
    }
    active = gpu_manager.active_package_download()
    assert active is not None
    assert active["package"] == "cuda"
    assert active["state"] == "downloading"
    assert active["progress_pct"] == 2.3
    assert "NVIDIA CUDA" in active["name"]

    gpu_manager.PACKAGE_STATUS["cuda"]["state"] = "ready"
    assert gpu_manager.active_package_download() is None


def test_uninstall_package_rejects_unknown_or_traversal(tmp_path):
    backends_dir = tmp_path / "backends"
    backends_dir.mkdir()
    outside_dir = tmp_path / "keep_me"
    outside_dir.mkdir()
    (outside_dir / "marker.txt").write_text("safe", encoding="utf-8")

    with patch.dict(os.environ, {"LEXICON_BACKENDS_DIR": str(backends_dir)}):
        for bad_id in ("unknown", "../keep_me", "..\\keep_me", "cuda/sub"):
            with pytest.raises(ValueError):
                gpu_manager.uninstall_package(bad_id)

    assert (outside_dir / "marker.txt").exists()


def test_start_and_cancel_package_reject_unknown_id():
    gpu_manager.PACKAGE_STATUS.clear()
    with pytest.raises(ValueError):
        gpu_manager.start_package_download_async("../evil")

    with pytest.raises(ValueError):
        gpu_manager.cancel_package_download("../evil")

    assert "../evil" not in gpu_manager.PACKAGE_STATUS
    assert "../evil" not in gpu_manager._CANCELLED_PACKAGES


def test_start_package_download_async_deduplicates_concurrent_calls(tmp_path, monkeypatch):
    gpu_manager.PACKAGE_STATUS.clear()
    with gpu_manager._CANCEL_LOCK:
        gpu_manager._CANCELLED_PACKAGES.clear()

    whl_bytes = create_dummy_whl_bytes({
        "llama_cpp/lib/llama.dll": b"llama",
        "llama_cpp/lib/ggml-vulkan.dll": b"vulkan",
    })
    set_windows_package_sha(monkeypatch, "vulkan", hashlib.sha256(whl_bytes).hexdigest())

    class FakeResp:
        headers = {"Content-Length": str(len(whl_bytes))}

        def __init__(self, data):
            self._buf = io.BytesIO(data)

        def read(self, n=-1):
            return self._buf.read(n)

        def __enter__(self):
            return self

        def __exit__(self, *args):
            pass

    urlopen_count = 0
    count_lock = threading.Lock()
    allow_finish = threading.Event()
    worker_started = threading.Event()

    def slow_urlopen(*_args, **_kwargs):
        nonlocal urlopen_count
        with count_lock:
            urlopen_count += 1
        worker_started.set()
        allow_finish.wait(timeout=3.0)
        return FakeResp(whl_bytes)

    orig_get_status = gpu_manager.get_package_status

    def paused_get_status(pkg_id):
        res = orig_get_status(pkg_id)
        time.sleep(0.03)
        return res

    start_barrier = threading.Barrier(4)
    results = []

    def caller():
        start_barrier.wait(timeout=2.0)
        results.append(gpu_manager.start_package_download_async("vulkan"))

    try:
        with (
            patch.dict(os.environ, {"LEXICON_BACKENDS_DIR": str(tmp_path)}),
            patch("sys.platform", "win32"),
            patch("platform.machine", return_value="AMD64"),
            patch.object(gpu_manager, "get_package_status", side_effect=paused_get_status),
            patch("urllib.request.urlopen", side_effect=slow_urlopen),
            patch("gpu_manager.configure_engine_library_path"),
        ):
            threads = [threading.Thread(target=caller) for _ in range(4)]
            for t in threads:
                t.start()
            for t in threads:
                t.join(timeout=3.0)

            assert worker_started.wait(timeout=2.0)
            time.sleep(0.05)
            allow_finish.set()
            # Wait briefly for single worker thread to release lock cleanly
            deadline = time.monotonic() + 3.0
            while gpu_manager._DOWNLOAD_LOCKS["vulkan"].locked() and time.monotonic() < deadline:
                time.sleep(0.01)

        assert urlopen_count == 1
        assert len(results) == 4
        assert all(r.get("state") in ("downloading", "extracting", "ready") for r in results)
    finally:
        allow_finish.set()
        gpu_manager.PACKAGE_STATUS.clear()


def test_uninstall_package_waits_for_active_download_and_prevents_overwrite(tmp_path, monkeypatch):
    gpu_manager.PACKAGE_STATUS.clear()
    with gpu_manager._CANCEL_LOCK:
        gpu_manager._CANCELLED_PACKAGES.clear()

    whl_bytes = create_dummy_whl_bytes({
        "llama_cpp/lib/llama.dll": b"llama",
        "llama_cpp/lib/ggml-vulkan.dll": b"vulkan",
    })
    set_windows_package_sha(monkeypatch, "vulkan", hashlib.sha256(whl_bytes).hexdigest())

    class FakeResp:
        headers = {"Content-Length": str(len(whl_bytes))}

        def __init__(self, data):
            self._buf = io.BytesIO(data)

        def read(self, n=-1):
            return self._buf.read(n)

        def __enter__(self):
            return self

        def __exit__(self, *args):
            pass

    extract_entered = threading.Event()
    allow_extract_finish = threading.Event()
    uninstall_done = threading.Event()
    uninstall_result = {}
    orig_extract = gpu_manager._extract_whl_libraries

    def paused_extract(archive_path, destination_dir):
        count = orig_extract(archive_path, destination_dir)
        extract_entered.set()
        allow_extract_finish.wait(timeout=3.0)
        return count

    dl_thread = None
    uninst_thread = None
    try:
        with (
            patch.dict(os.environ, {"LEXICON_BACKENDS_DIR": str(tmp_path)}),
            patch("sys.platform", "win32"),
            patch("platform.machine", return_value="AMD64"),
            patch("urllib.request.urlopen", return_value=FakeResp(whl_bytes)),
            patch.object(gpu_manager, "_extract_whl_libraries", side_effect=paused_extract),
            patch("gpu_manager.configure_engine_library_path"),
        ):
            dl_thread = threading.Thread(
                target=lambda: gpu_manager.download_and_install_package("vulkan")
            )
            dl_thread.start()
            assert extract_entered.wait(timeout=3.0)

            def run_uninstall():
                uninstall_result["ok"] = gpu_manager.uninstall_package("vulkan")
                uninstall_done.set()

            uninst_thread = threading.Thread(target=run_uninstall)
            uninst_thread.start()

            # Uninstall must serialize behind the active _DOWNLOAD_LOCKS["vulkan"]
            assert not uninstall_done.wait(timeout=0.08)
            allow_extract_finish.set()
            dl_thread.join(timeout=3.0)
            uninst_thread.join(timeout=3.0)

            assert uninstall_done.is_set()
            assert uninstall_result["ok"] is True
            assert gpu_manager.PACKAGE_STATUS["vulkan"]["state"] == "idle"
            assert gpu_manager.is_package_installed("vulkan") is False
            assert gpu_manager.get_preferred_backend() is None
    finally:
        allow_extract_finish.set()
        if dl_thread is not None:
            dl_thread.join(timeout=3.0)
        if uninst_thread is not None:
            uninst_thread.join(timeout=3.0)
        gpu_manager.PACKAGE_STATUS.clear()


class FakeDownloadResponse:
    def __init__(self, payload: bytes):
        self._buffer = io.BytesIO(payload)
        self.headers = {"Content-Length": str(len(payload))}

    def read(self, size: int = -1) -> bytes:
        return self._buffer.read(size)

    def __enter__(self):
        return self

    def __exit__(self, *_args):
        return False


def clear_cuda_search_dirs(monkeypatch):
    for name in (
        "CUDA_PATH",
        "CUDA_PATH_V12_4",
        "CUDA_PATH_V12_5",
        "CUDA_PATH_V12_0",
    ):
        monkeypatch.delenv(name, raising=False)


def test_download_package_with_zero_content_length_completes(tmp_path):
    gpu_manager.PACKAGE_STATUS.clear()
    with gpu_manager._CANCEL_LOCK:
        gpu_manager._CANCELLED_PACKAGES.clear()
    whl_bytes = create_dummy_whl_bytes(
        {
            "llama_cpp/lib/llama.dll": b"llama",
            "llama_cpp/lib/ggml-vulkan.dll": b"vulkan",
        }
    )
    spec = {
        "id": "vulkan",
        "url": "https://example.invalid/vulkan.whl",
        "sha256": hashlib.sha256(whl_bytes).hexdigest(),
        "download_size_bytes": len(whl_bytes),
        "extracted_size_bytes": len(whl_bytes) * 2,
    }

    class ZeroLengthResponse(FakeDownloadResponse):
        def __init__(self, payload: bytes):
            super().__init__(payload)
            self.headers = {"Content-Length": "0"}

    fake_now = [100.0]

    def advancing_time():
        fake_now[0] += 0.25
        return fake_now[0]

    try:
        with (
            patch.dict(os.environ, {"LEXICON_BACKENDS_DIR": str(tmp_path)}),
            patch.object(gpu_manager, "_free_disk_bytes", return_value=10**12),
            patch.object(gpu_manager, "set_preferred_backend"),
            patch.object(gpu_manager, "configure_engine_library_path"),
            patch.object(gpu_manager, "_invalidate_hardware_cache"),
            patch.object(gpu_manager.time, "time", side_effect=advancing_time),
            patch(
                "urllib.request.urlopen",
                return_value=ZeroLengthResponse(whl_bytes),
            ),
        ):
            status = gpu_manager._download_and_install_locked("vulkan", spec)
    finally:
        gpu_manager.PACKAGE_STATUS.clear()
        with gpu_manager._CANCEL_LOCK:
            gpu_manager._CANCELLED_PACKAGES.clear()

    assert status["state"] == "ready"
    assert status["bytes_total"] == 0
    assert status["bytes_done"] == len(whl_bytes)
    assert status["progress_pct"] == 100.0
    assert status["error"] is None
    assert (tmp_path / "vulkan" / "llama.dll").exists()


def test_gpu_package_checksums_are_pinned():
    """GPU packs and the CUDA runtime ZIP must match the published digests."""
    cuda_windows = gpu_manager.PACKAGE_REGISTRY["cuda"]["platforms"]["win32"]["amd64"]
    vulkan_windows = gpu_manager.PACKAGE_REGISTRY["vulkan"]["platforms"]["win32"][
        "amd64"
    ]
    assert cuda_windows["url"].endswith("win_amd64.whl")
    assert cuda_windows["sha256"] == (
        "d4655623f6256316bd66981d06dd35f2d54bccfd35b4b62ca6665ded2d237a3d"
    )
    assert vulkan_windows["url"].endswith("win_amd64.whl")
    assert vulkan_windows["sha256"] == (
        "8cfeb11af0405a2c76e7b93a677573575c631e8bc176b9af57a49dca7caffb17"
    )
    assert gpu_manager.CUDA_RUNTIME_ZIP_SHA256 == (
        "8c79a9b226de4b3cacfd1f83d24f962d0773be79f1e7b75c6af4ded7e32ae1d6"
    )


def test_download_package_verifies_checksum_and_extracts(tmp_path, monkeypatch):
    gpu_manager.PACKAGE_STATUS.clear()
    whl_bytes = create_dummy_whl_bytes(
        {
            "llama_cpp/lib/llama.dll": b"llama",
            "llama_cpp/lib/ggml-vulkan.dll": b"vulkan",
        }
    )
    set_windows_package_sha(monkeypatch, "vulkan", hashlib.sha256(whl_bytes).hexdigest())
    try:
        with (
            patch.dict(os.environ, {"LEXICON_BACKENDS_DIR": str(tmp_path)}),
            patch("sys.platform", "win32"),
            patch("platform.machine", return_value="AMD64"),
            patch.object(gpu_manager, "_free_disk_bytes", return_value=10**12),
            patch.object(gpu_manager, "set_preferred_backend"),
            patch.object(gpu_manager, "configure_engine_library_path"),
            patch.object(gpu_manager, "_invalidate_hardware_cache"),
            patch(
                "urllib.request.urlopen",
                return_value=FakeDownloadResponse(whl_bytes),
            ),
        ):
            status = gpu_manager.download_and_install_package("vulkan")
    finally:
        gpu_manager.PACKAGE_STATUS.clear()
        with gpu_manager._CANCEL_LOCK:
            gpu_manager._CANCELLED_PACKAGES.clear()

    assert status["state"] == "ready"
    pkg_dir = tmp_path / "vulkan"
    assert (pkg_dir / "llama.dll").read_bytes() == b"llama"
    assert (pkg_dir / "ggml-vulkan.dll").read_bytes() == b"vulkan"
    assert not (tmp_path / ".tmp_vulkan").exists()


def test_download_package_rejects_bad_checksum_before_extraction(
    tmp_path, monkeypatch
):
    gpu_manager.PACKAGE_STATUS.clear()
    whl_bytes = create_dummy_whl_bytes(
        {
            "llama_cpp/lib/llama.dll": b"llama",
            "llama_cpp/lib/ggml-vulkan.dll": b"vulkan",
        }
    )
    set_windows_package_sha(monkeypatch, "vulkan", "0" * 64)
    try:
        with (
            patch.dict(os.environ, {"LEXICON_BACKENDS_DIR": str(tmp_path)}),
            patch("sys.platform", "win32"),
            patch("platform.machine", return_value="AMD64"),
            patch.object(gpu_manager, "_free_disk_bytes", return_value=10**12),
            patch.object(gpu_manager, "set_preferred_backend"),
            patch.object(gpu_manager, "configure_engine_library_path"),
            patch.object(gpu_manager, "_invalidate_hardware_cache"),
            patch.object(gpu_manager, "_extract_whl_libraries") as extract_mock,
            patch(
                "urllib.request.urlopen",
                return_value=FakeDownloadResponse(whl_bytes),
            ),
        ):
            status = gpu_manager.download_and_install_package("vulkan")
    finally:
        gpu_manager.PACKAGE_STATUS.clear()
        with gpu_manager._CANCEL_LOCK:
            gpu_manager._CANCELLED_PACKAGES.clear()

    assert status["state"] == "error"
    assert "Checksum mismatch" in status["error"]
    assert "try again" in status["error"].lower()
    extract_mock.assert_not_called()
    assert not (tmp_path / ".tmp_vulkan").exists()
    assert not list(tmp_path.rglob("*.whl"))
    assert not list(tmp_path.rglob("*.dll"))


def test_ensure_cuda_dependencies_verifies_zip_checksum_and_extracts(
    tmp_path, monkeypatch
):
    pkg_dir = tmp_path / "cuda"
    pkg_dir.mkdir()
    zip_bytes = create_dummy_whl_bytes(
        {
            "cublas64_12.dll": b"cublas",
            "cublasLt64_12.dll": b"cublasLt",
            "cudart64_12.dll": b"cudart",
            "unrelated.dll": b"unrelated",
        }
    )
    monkeypatch.setattr(
        gpu_manager,
        "CUDA_RUNTIME_ZIP_SHA256",
        hashlib.sha256(zip_bytes).hexdigest(),
    )
    clear_cuda_search_dirs(monkeypatch)
    seen = []

    def fake_urlopen(request, timeout=0):
        seen.append((request.full_url, timeout))
        return FakeDownloadResponse(zip_bytes)

    with (
        patch("sys.platform", "win32"),
        patch("glob.glob", return_value=[]),
        patch("urllib.request.urlopen", side_effect=fake_urlopen),
    ):
        assert gpu_manager.ensure_cuda_dependencies(pkg_dir) is True

    assert seen == [(gpu_manager.CUDA_RUNTIME_ZIP_URL, 30)]
    assert {item.name for item in pkg_dir.iterdir()} == {
        "cublas64_12.dll",
        "cublasLt64_12.dll",
        "cudart64_12.dll",
    }
    assert (pkg_dir / "cublas64_12.dll").read_bytes() == b"cublas"
    assert (pkg_dir / "cublasLt64_12.dll").read_bytes() == b"cublasLt"
    assert (pkg_dir / "cudart64_12.dll").read_bytes() == b"cudart"


def test_ensure_cuda_dependencies_rejects_bad_zip_checksum(tmp_path, monkeypatch):
    pkg_dir = tmp_path / "cuda"
    pkg_dir.mkdir()
    zip_bytes = create_dummy_whl_bytes(
        {
            "cublas64_12.dll": b"cublas",
            "cublasLt64_12.dll": b"cublasLt",
            "cudart64_12.dll": b"cudart",
        }
    )
    monkeypatch.setattr(gpu_manager, "CUDA_RUNTIME_ZIP_SHA256", "0" * 64)
    clear_cuda_search_dirs(monkeypatch)

    with (
        patch("sys.platform", "win32"),
        patch("glob.glob", return_value=[]),
        patch(
            "urllib.request.urlopen",
            return_value=FakeDownloadResponse(zip_bytes),
        ),
        patch.object(gpu_manager.zipfile, "ZipFile") as zip_mock,
    ):
        with pytest.raises(RuntimeError, match="Checksum mismatch") as excinfo:
            gpu_manager.ensure_cuda_dependencies(pkg_dir)

    zip_mock.assert_not_called()
    assert "try again" in str(excinfo.value).lower()
    assert list(pkg_dir.iterdir()) == []
    assert not list(tmp_path.rglob("*.zip"))


def test_verify_sha256_rejects_unpinned_digest():
    with pytest.raises(RuntimeError, match="no valid pinned SHA-256 checksum"):
        gpu_manager._verify_sha256("GPU wheel", "", "a" * 64)


def test_ensure_cuda_dependencies_rejects_zip_missing_required_files(
    tmp_path, monkeypatch
):
    pkg_dir = tmp_path / "cuda"
    pkg_dir.mkdir()
    zip_bytes = create_dummy_whl_bytes(
        {
            "cublas64_12.dll": b"cublas",
            "cublasLt64_12.dll": b"cublasLt",
        }
    )
    monkeypatch.setattr(
        gpu_manager,
        "CUDA_RUNTIME_ZIP_SHA256",
        hashlib.sha256(zip_bytes).hexdigest(),
    )
    clear_cuda_search_dirs(monkeypatch)

    with (
        patch("sys.platform", "win32"),
        patch("glob.glob", return_value=[]),
        patch(
            "urllib.request.urlopen",
            return_value=FakeDownloadResponse(zip_bytes),
        ),
    ):
        with pytest.raises(
            RuntimeError, match="missing required files: cudart64_12.dll"
        ) as excinfo:
            gpu_manager.ensure_cuda_dependencies(pkg_dir)

    assert "try again" in str(excinfo.value).lower()
    assert list(pkg_dir.iterdir()) == []


def test_ensure_cuda_dependencies_reports_invalid_zip_archive(
    tmp_path, monkeypatch
):
    pkg_dir = tmp_path / "cuda"
    pkg_dir.mkdir()
    bad_zip_bytes = b"not a zip archive"
    monkeypatch.setattr(
        gpu_manager,
        "CUDA_RUNTIME_ZIP_SHA256",
        hashlib.sha256(bad_zip_bytes).hexdigest(),
    )
    clear_cuda_search_dirs(monkeypatch)

    with (
        patch("sys.platform", "win32"),
        patch("glob.glob", return_value=[]),
        patch(
            "urllib.request.urlopen",
            return_value=FakeDownloadResponse(bad_zip_bytes),
        ),
    ):
        with pytest.raises(RuntimeError, match="not a valid ZIP archive") as excinfo:
            gpu_manager.ensure_cuda_dependencies(pkg_dir)

    assert "network" not in str(excinfo.value).lower()
    assert "try again" in str(excinfo.value).lower()
    assert list(pkg_dir.iterdir()) == []


def test_cuda_install_with_bad_zip_checksum_writes_no_dlls(
    tmp_path, monkeypatch
):
    gpu_manager.PACKAGE_STATUS.clear()
    whl_bytes = create_dummy_whl_bytes(
        {
            "llama_cpp/lib/llama.dll": b"llama",
            "llama_cpp/lib/ggml-cuda.dll": b"cuda",
        }
    )
    zip_bytes = create_dummy_whl_bytes(
        {
            "cublas64_12.dll": b"cublas",
            "cublasLt64_12.dll": b"cublasLt",
            "cudart64_12.dll": b"cudart",
        }
    )
    set_windows_package_sha(monkeypatch, "cuda", hashlib.sha256(whl_bytes).hexdigest())
    monkeypatch.setattr(
        gpu_manager,
        "CUDA_RUNTIME_ZIP_SHA256",
        "0" * 64,
    )
    clear_cuda_search_dirs(monkeypatch)
    responses = iter(
        (FakeDownloadResponse(whl_bytes), FakeDownloadResponse(zip_bytes))
    )

    def fake_urlopen(*_args, **_kwargs):
        return next(responses)

    try:
        with (
            patch("sys.platform", "win32"),
            patch("platform.machine", return_value="AMD64"),
            patch("glob.glob", return_value=[]),
            patch.dict(os.environ, {"LEXICON_BACKENDS_DIR": str(tmp_path)}),
            patch.object(gpu_manager, "_free_disk_bytes", return_value=10**12),
            patch.object(gpu_manager, "set_preferred_backend"),
            patch.object(gpu_manager, "configure_engine_library_path"),
            patch.object(gpu_manager, "_invalidate_hardware_cache"),
            patch("urllib.request.urlopen", side_effect=fake_urlopen),
        ):
            status = gpu_manager.download_and_install_package("cuda")
    finally:
        gpu_manager.PACKAGE_STATUS.clear()
        with gpu_manager._CANCEL_LOCK:
            gpu_manager._CANCELLED_PACKAGES.clear()

    assert status["state"] == "error"
    assert "Checksum mismatch" in status["error"]
    assert "CUDA runtime ZIP" in status["error"]
    assert not list(tmp_path.rglob("*.dll"))
    assert not (tmp_path / ".tmp_cuda").exists()
    assert not list(tmp_path.rglob("*.zip"))


def test_ensure_cuda_dependencies_surfaces_zip_download_error(
    tmp_path, monkeypatch
):
    pkg_dir = tmp_path / "cuda"
    pkg_dir.mkdir()
    clear_cuda_search_dirs(monkeypatch)

    with (
        patch("sys.platform", "win32"),
        patch("glob.glob", return_value=[]),
        patch("urllib.request.urlopen", side_effect=OSError("network down")),
    ):
        with pytest.raises(
            RuntimeError, match="Check the network connection"
        ) as excinfo:
            gpu_manager.ensure_cuda_dependencies(pkg_dir)

    assert "try again" in str(excinfo.value).lower()
    assert list(pkg_dir.iterdir()) == []


def test_start_then_immediate_cancel_does_not_overwrite_cancellation(tmp_path):
    gpu_manager.PACKAGE_STATUS.clear()
    with gpu_manager._CANCEL_LOCK:
        gpu_manager._CANCELLED_PACKAGES.clear()

    original_thread_cls = threading.Thread
    captured_threads = []

    class DeferredThread(original_thread_cls):
        def start(self):
            captured_threads.append(self)

        def real_start(self):
            super().start()

    try:
        with (
            patch.dict(os.environ, {"LEXICON_BACKENDS_DIR": str(tmp_path)}),
            patch("sys.platform", "win32"),
            patch("platform.machine", return_value="AMD64"),
            patch("gpu_manager.threading.Thread", DeferredThread),
            patch(
                "urllib.request.urlopen",
                side_effect=AssertionError("must not fetch after cancel"),
            ),
            patch("gpu_manager.configure_engine_library_path"),
        ):
            status = gpu_manager.start_package_download_async("vulkan")
            assert status["state"] == "downloading"
            cancelled = gpu_manager.cancel_package_download("vulkan")
            assert cancelled["state"] == "cancelled"

            assert len(captured_threads) == 1
            captured_threads[0].real_start()
            captured_threads[0].join(timeout=3.0)

            assert gpu_manager.PACKAGE_STATUS["vulkan"]["state"] == "cancelled"
            assert gpu_manager.is_package_installed("vulkan") is False

        assert not gpu_manager._DOWNLOAD_LOCKS["vulkan"].locked()
    finally:
        gpu_manager.PACKAGE_STATUS.clear()
        with gpu_manager._CANCEL_LOCK:
            gpu_manager._CANCELLED_PACKAGES.clear()


def test_download_package_hides_raw_unexpected_exception_details(tmp_path):
    """Unexpected download errors must not leak host paths or raw exception text."""
    gpu_manager.PACKAGE_STATUS.clear()
    with gpu_manager._CANCEL_LOCK:
        gpu_manager._CANCELLED_PACKAGES.clear()

    secret_path = r"C:\Users\alice\secret\internal.whl"
    spec = {
        "id": "vulkan",
        "name": "Vulkan GPU Acceleration Pack",
        "url": "https://example.invalid/vulkan.whl",
        "sha256": "a" * 64,
        "download_size_bytes": 16,
        "extracted_size_bytes": 32,
    }
    try:
        with (
            patch.dict(os.environ, {"LEXICON_BACKENDS_DIR": str(tmp_path)}),
            patch.object(gpu_manager, "_free_disk_bytes", return_value=10**12),
            patch(
                "urllib.request.urlopen",
                side_effect=OSError(f"cannot open {secret_path}"),
            ),
        ):
            status = gpu_manager._download_and_install_locked("vulkan", spec)
    finally:
        gpu_manager.PACKAGE_STATUS.clear()
        with gpu_manager._CANCEL_LOCK:
            gpu_manager._CANCELLED_PACKAGES.clear()

    assert status["state"] == "error"
    assert secret_path not in status["error"]
    assert "try again" in status["error"].lower()



