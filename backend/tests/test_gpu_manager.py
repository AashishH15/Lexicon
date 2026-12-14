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


def test_start_package_download_async_deduplicates_concurrent_calls(tmp_path):
    gpu_manager.PACKAGE_STATUS.clear()
    with gpu_manager._CANCEL_LOCK:
        gpu_manager._CANCELLED_PACKAGES.clear()

    whl_bytes = create_dummy_whl_bytes({
        "llama_cpp/lib/llama.dll": b"llama",
        "llama_cpp/lib/ggml-vulkan.dll": b"vulkan",
    })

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


def test_uninstall_package_waits_for_active_download_and_prevents_overwrite(tmp_path):
    gpu_manager.PACKAGE_STATUS.clear()
    with gpu_manager._CANCEL_LOCK:
        gpu_manager._CANCELLED_PACKAGES.clear()

    whl_bytes = create_dummy_whl_bytes({
        "llama_cpp/lib/llama.dll": b"llama",
        "llama_cpp/lib/ggml-vulkan.dll": b"vulkan",
    })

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



