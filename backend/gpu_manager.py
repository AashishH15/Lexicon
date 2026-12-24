import hashlib
import json
import os
import platform
import shutil
import sys
import tempfile
import threading
import time
import urllib.request
import zipfile
from collections import defaultdict
from pathlib import Path

# Pinned releases from abetlen/llama-cpp-python matching the bundled engine version.
# SHA-256 digests come from the GitHub release asset metadata.
PACKAGE_REGISTRY = {
    "cuda": {
        "id": "cuda",
        "name": "NVIDIA CUDA 12.4 Acceleration Pack",
        "backend": "CUDA",
        "vendor": "NVIDIA",
        "version": "0.3.34-cu124",
        "download_size_bytes": 536551897,
        "extracted_size_bytes": 1717986918,  # ~1.6 GB uncompressed
        "platforms": {
            "win32": {
                "amd64": {
                    "url": (
                        "https://github.com/abetlen/llama-cpp-python/releases/download/"
                        "v0.3.34-cu124/llama_cpp_python-0.3.34-py3-none-win_amd64.whl"
                    ),
                    "sha256": (
                        "d4655623f6256316bd66981d06dd35f2d54bccfd35b4b62ca6665ded2d237a3d"
                    ),
                },
            },
        },
        "required_dlls": [
            "llama.dll" if sys.platform == "win32" else "libllama.so",
            "ggml-cuda.dll" if sys.platform == "win32" else "libggml-cuda.so",
        ],
        "description": "Enables Tensor Core and fast VRAM offload on NVIDIA GeForce / RTX GPUs.",
    },
    "vulkan": {
        "id": "vulkan",
        "name": "Vulkan GPU Acceleration Pack",
        "backend": "Vulkan",
        "vendor": "AMD/Intel",
        "version": "0.3.34-vulkan",
        "download_size_bytes": 42323234,
        "extracted_size_bytes": 104857600,  # ~100 MB uncompressed
        "platforms": {
            "win32": {
                "amd64": {
                    "url": (
                        "https://github.com/abetlen/llama-cpp-python/releases/download/"
                        "v0.3.34-vulkan/llama_cpp_python-0.3.34-py3-none-win_amd64.whl"
                    ),
                    "sha256": (
                        "8cfeb11af0405a2c76e7b93a677573575c631e8bc176b9af57a49dca7caffb17"
                    ),
                },
            },
        },
        "required_dlls": [
            "llama.dll" if sys.platform == "win32" else "libllama.so",
            "ggml-vulkan.dll" if sys.platform == "win32" else "libggml-vulkan.so",
        ],
        "description": (
            "Enables cross-vendor GPU acceleration (Vulkan 1.3+) on AMD Radeon, "
            "Intel Arc, and integrated GPUs."
        ),
    },
}

_DOWNLOAD_LOCKS = defaultdict(threading.Lock)
_START_LOCKS = defaultdict(threading.Lock)
_CANCEL_LOCK = threading.Lock()
_CANCELLED_PACKAGES: set[str] = set()

PACKAGE_STATUS: dict[str, dict] = {}


def _resolve_package_spec(package_id: str) -> dict | None:
    """Return package metadata and download details for this OS and architecture."""
    spec = PACKAGE_REGISTRY.get(package_id)
    if not spec:
        return None
    machine = str(platform.machine() or "").lower()
    if machine in ("amd64", "x86_64", "x64"):
        machine = "amd64"
    variant = spec.get("platforms", {}).get(sys.platform.lower(), {}).get(machine)
    if not variant:
        return None
    common = {key: value for key, value in spec.items() if key != "platforms"}
    return {**common, **variant}


def _require_package_spec(package_id: str) -> tuple[str, dict]:
    """Return the canonical registry ID and metadata for a package."""
    spec = PACKAGE_REGISTRY.get(package_id)
    if not spec:
        raise ValueError(f"Unknown package {package_id!r}")
    return str(spec["id"]), spec


def _require_platform_spec(package_id: str) -> tuple[str, dict]:
    """Return package ID and download metadata, or raise when unsupported."""
    canonical_id, _ = _require_package_spec(package_id)
    spec = _resolve_package_spec(canonical_id)
    if spec is None:
        raise ValueError(f"Package {package_id!r} is not supported on this platform")
    return canonical_id, spec


def get_backends_dir() -> Path:
    """Return the base path where downloaded accelerator packages reside."""
    override = os.environ.get("LEXICON_BACKENDS_DIR")
    if override:
        path = Path(override)
        path.mkdir(parents=True, exist_ok=True)
        return path

    if sys.platform == "win32":
        local_app_data = os.environ.get("LOCALAPPDATA")
        base = Path(local_app_data) if local_app_data else (Path.home() / "AppData" / "Local")
        path = base / "Lexicon" / "backends"
    elif sys.platform == "darwin":
        path = Path.home() / "Library" / "Application Support" / "Lexicon" / "backends"
    else:
        path = Path.home() / ".local" / "share" / "Lexicon" / "backends"

    path.mkdir(parents=True, exist_ok=True)
    return path


def is_package_installed(package_id: str) -> bool:
    """Verify all required binaries exist inside the package target directory."""
    spec = PACKAGE_REGISTRY.get(package_id)
    if not spec:
        return False

    pkg_dir = get_backends_dir() / str(spec["id"])
    if not pkg_dir.is_dir():
        return False

    required = spec.get("required_dlls", [])
    for dll in required:
        if not (pkg_dir / dll).exists():
            return False
    return True


_PREFERRED_BACKEND: str | None = None
CUDA_RUNTIME_ZIP_URL = (
    "https://github.com/ggml-org/llama.cpp/releases/download/"
    "b11117/cudart-llama-bin-win-cuda-12.4-x64.zip"
)
CUDA_RUNTIME_ZIP_SHA256 = (
    "8c79a9b226de4b3cacfd1f83d24f962d0773be79f1e7b75c6af4ded7e32ae1d6"
)


def _get_pref_file() -> Path:
    return get_backends_dir() / "preferred_backend.json"


def get_preferred_backend() -> str | None:
    """Return user-selected runtime override, if configured."""
    global _PREFERRED_BACKEND
    pref_file = _get_pref_file()
    if pref_file.is_file():
        try:
            with open(pref_file, "r", encoding="utf-8") as f:
                data = json.load(f)
                val = data.get("preferred_backend")
                if val in ("cuda", "vulkan", "cpu"):
                    return val
        except Exception:
            pass
        return None
    return _PREFERRED_BACKEND


def set_preferred_backend(backend: str | None) -> None:
    """Set and persist user-selected runtime override."""
    global _PREFERRED_BACKEND
    if backend is not None:
        backend = backend.lower()
        if backend not in ("cuda", "vulkan", "cpu"):
            raise ValueError(f"Invalid backend {backend!r}")
    _PREFERRED_BACKEND = backend
    pref_file = _get_pref_file()
    try:
        if backend is None:
            if pref_file.exists():
                pref_file.unlink(missing_ok=True)
        else:
            pref_file.parent.mkdir(parents=True, exist_ok=True)
            with open(pref_file, "w", encoding="utf-8") as f:
                json.dump({"preferred_backend": backend}, f)
    except Exception:
        pass


def has_nvidia_gpu() -> bool:
    """Quickly check if the machine has an accessible NVIDIA GPU."""
    return bool(shutil.which("nvidia-smi"))


def _verify_sha256(label: str, expected: str, actual: str) -> None:
    """Check an archive digest and raise an actionable error on mismatch."""
    expected_value = str(expected or "").strip().lower()
    actual_value = str(actual or "").strip().lower()
    expected_is_hex = len(expected_value) == 64 and all(
        ch in "0123456789abcdef" for ch in expected_value
    )
    if not expected_is_hex:
        raise RuntimeError(
            f"{label} has no valid pinned SHA-256 checksum. "
            "Reinstall Lexicon and try again."
        )
    if actual_value != expected_value:
        raise RuntimeError(
            f"Checksum mismatch for {label}. "
            f"Expected {expected_value}, got {actual_value}. "
            "Delete the package and try again."
        )


def ensure_cuda_dependencies(pkg_dir: Path) -> bool:
    """Ensure cublas64_12.dll, cublasLt64_12.dll, and cudart64_12.dll exist in pkg_dir.

    Raise RuntimeError when the companion ZIP download, checksum, or files fail.
    """
    if sys.platform != "win32":
        return True

    required_cuda_dlls = ["cublas64_12.dll", "cublasLt64_12.dll", "cudart64_12.dll"]
    missing = [name for name in required_cuda_dlls if not (pkg_dir / name).exists()]
    if not missing:
        return True

    # 1. Search local machine directories for existing official CUDA 12.x binaries
    search_dirs: list[Path] = []
    for env_var in ("CUDA_PATH", "CUDA_PATH_V12_4", "CUDA_PATH_V12_5", "CUDA_PATH_V12_0"):
        val = os.environ.get(env_var)
        if val:
            search_dirs.append(Path(val) / "bin")

    local_app_data = os.environ.get("LOCALAPPDATA", "")
    program_files = os.environ.get("ProgramFiles", "")

    import glob

    search_patterns = [
        os.path.join(
            local_app_data,
            "Programs",
            "Python",
            "Python3*",
            "Lib",
            "site-packages",
            "nvidia",
            "*",
            "bin",
        ),
        os.path.join(program_files, "Python3*", "Lib", "site-packages", "nvidia", "*", "bin"),
        os.path.join(program_files, "NVIDIA GPU Computing Toolkit", "CUDA", "v12*", "bin"),
        os.path.join(
            os.path.expanduser("~"), "miniconda3", "Lib", "site-packages", "nvidia", "*", "bin"
        ),
        os.path.join(
            os.path.expanduser("~"), "anaconda3", "Lib", "site-packages", "nvidia", "*", "bin"
        ),
        os.path.join(
            os.path.expanduser("~"),
            ".conda",
            "envs",
            "*",
            "Lib",
            "site-packages",
            "nvidia",
            "*",
            "bin",
        ),
    ]
    for pattern in search_patterns:
        for match in glob.glob(pattern):
            search_dirs.append(Path(match))

    for name in list(missing):
        for sdir in search_dirs:
            candidate = sdir / name
            if candidate.is_file():
                try:
                    shutil.copy2(candidate, pkg_dir / name)
                    missing.remove(name)
                    break
                except Exception:
                    pass

    if not missing:
        return True

    # 2. Fall back to the official companion zip from llama.cpp releases.
    # Write to a temporary file so the digest is verified before extraction.
    pkg_dir.mkdir(parents=True, exist_ok=True)
    digest = hashlib.sha256()
    temp_zip_path = None
    try:
        with tempfile.NamedTemporaryFile(
            prefix=".cuda-runtime-",
            suffix=".zip",
            dir=str(pkg_dir),
            delete=False,
        ) as temporary_zip:
            temp_zip_path = Path(temporary_zip.name)

        req = urllib.request.Request(
            CUDA_RUNTIME_ZIP_URL,
            headers={"User-Agent": "Lexicon/0.11.0"},
        )
        with urllib.request.urlopen(req, timeout=30) as resp, temp_zip_path.open(
            "wb"
        ) as out_file:
            while chunk := resp.read(1024 * 1024):
                out_file.write(chunk)
                digest.update(chunk)

        _verify_sha256(
            "CUDA runtime ZIP",
            CUDA_RUNTIME_ZIP_SHA256,
            digest.hexdigest(),
        )

        with zipfile.ZipFile(temp_zip_path, "r") as zf:
            names = set(zf.namelist())
            absent = [name for name in missing if name not in names]
            if absent:
                raise RuntimeError(
                    "The CUDA runtime ZIP is missing required files: "
                    + ", ".join(absent)
                    + ". Delete the package and try again."
                )
            for name in missing:
                with zf.open(name) as src, open(pkg_dir / name, "wb") as dst:
                    shutil.copyfileobj(src, dst)
    except zipfile.BadZipFile as exc:
        raise RuntimeError(
            "The CUDA runtime ZIP is not a valid ZIP archive. "
            "Delete the package and try again."
        ) from exc
    except OSError as exc:
        raise RuntimeError(
            "Could not install the CUDA runtime files. "
            "Check the network connection and try again."
        ) from exc
    finally:
        if temp_zip_path is not None:
            temp_zip_path.unlink(missing_ok=True)

    return all((pkg_dir / name).exists() for name in required_cuda_dlls)


def resolve_best_backend_path(has_nvidia: bool | None = None) -> Path | None:
    """Select the highest priority installed accelerator package.

    If the user explicitly selected a runtime, that choice takes priority.
    Otherwise, CUDA has precedence on NVIDIA hardware because cuBLAS yields
    higher throughput than generic Vulkan compute pipelines.
    """
    pref = get_preferred_backend()
    if pref == "cpu":
        return None
    if pref == "cuda" and is_package_installed("cuda") and has_nvidia is not False:
        return get_backends_dir() / "cuda"
    if pref == "vulkan" and is_package_installed("vulkan"):
        return get_backends_dir() / "vulkan"

    if has_nvidia is None:
        has_nvidia = has_nvidia_gpu()

    if has_nvidia and is_package_installed("cuda"):
        return get_backends_dir() / "cuda"

    if is_package_installed("vulkan"):
        return get_backends_dir() / "vulkan"

    return None


def configure_engine_library_path(has_nvidia: bool | None = None) -> Path | None:
    """Point llama_cpp to the chosen modular backend folder before import."""
    best_path = resolve_best_backend_path(has_nvidia=has_nvidia)
    if best_path and best_path.name == "cuda" and sys.platform == "win32":
        ensure_cuda_dependencies(best_path)
    if best_path:
        os.environ["LLAMA_CPP_LIB_PATH"] = str(best_path)
        if sys.platform == "win32":
            try:
                os.add_dll_directory(str(best_path))
            except Exception:
                pass
            os.environ["PATH"] = str(best_path) + os.pathsep + os.environ.get("PATH", "")
    return best_path


def get_available_packages(accelerators: dict, nv_info: dict) -> list[dict]:
    """List accelerator packs that can be installed on current machine."""
    cuda_spec = _resolve_package_spec("cuda")
    vulkan_spec = _resolve_package_spec("vulkan")
    if cuda_spec is None and vulkan_spec is None:
        return []

    results = []
    has_nvidia = bool(nv_info.get("cuda_available") and nv_info.get("name"))
    if not has_nvidia:
        for d in accelerators.get("dedicated", []):
            if d.get("vendor") == "NVIDIA":
                has_nvidia = True
                break

    has_amd_or_intel = False
    for group in ("dedicated", "integrated"):
        for dev in accelerators.get(group, []):
            if dev.get("vendor") in ("AMD", "Intel"):
                has_amd_or_intel = True
                break

    if has_nvidia:
        if cuda_spec is not None:
            cuda_status = get_package_status("cuda")
            results.append({
                **cuda_spec,
                "installed": is_package_installed("cuda"),
                "recommended": True,
                "status": cuda_status,
            })
        if vulkan_spec is not None:
            vulkan_status = get_package_status("vulkan")
            results.append({
                **vulkan_spec,
                "installed": is_package_installed("vulkan"),
                "recommended": False,
                "status": vulkan_status,
            })
    elif has_amd_or_intel and vulkan_spec is not None:
        vulkan_status = get_package_status("vulkan")
        results.append({
            **vulkan_spec,
            "installed": is_package_installed("vulkan"),
            "recommended": True,
            "status": vulkan_status,
        })

    return results


def get_package_status(package_id: str) -> dict:
    """Return progress and operational state of a given package."""
    spec = PACKAGE_REGISTRY.get(package_id, {})
    total_bytes = spec.get("download_size_bytes", 0)

    if package_id not in PACKAGE_STATUS:
        installed = is_package_installed(package_id)
        PACKAGE_STATUS[package_id] = {
            "package": package_id,
            "state": "ready" if installed else "idle",
            "bytes_done": total_bytes if installed else 0,
            "bytes_total": total_bytes,
            "progress_pct": 100.0 if installed else 0.0,
            "speed_mbps": 0.0,
            "error": None,
        }
    return dict(PACKAGE_STATUS[package_id])


def active_package_download() -> dict | None:
    """Return status dictionary for an actively downloading or extracting package.

    Returns None when no GPU package is downloading.
    """
    for pkg_id, status in list(PACKAGE_STATUS.items()):
        if status.get("state") in ("downloading", "extracting"):
            spec = PACKAGE_REGISTRY.get(pkg_id, {})
            return {
                **status,
                "name": spec.get("name", pkg_id),
                "backend": spec.get("backend", pkg_id),
            }
    return None


def _is_cancelled(package_id: str) -> bool:
    with _CANCEL_LOCK:
        return package_id in _CANCELLED_PACKAGES


def reset_cancellation(package_id: str) -> None:
    with _CANCEL_LOCK:
        _CANCELLED_PACKAGES.discard(package_id)


def cancel_package_download(package_id: str) -> dict:
    canonical_id, _ = _require_package_spec(package_id)
    with _CANCEL_LOCK:
        _CANCELLED_PACKAGES.add(canonical_id)
    status = get_package_status(canonical_id)
    status["state"] = "cancelled"
    PACKAGE_STATUS[canonical_id] = status
    return status


def _extract_whl_libraries(archive_path: Path, destination_dir: Path) -> int:
    """Extract only library files under llama_cpp/lib/ into destination folder.

    We discard unrelated Python bytecode and metadata to prevent polluting
    the runtime directory and save disk space.
    """
    destination_dir.mkdir(parents=True, exist_ok=True)
    count = 0
    with zipfile.ZipFile(archive_path, "r") as zf:
        for item in zf.infolist():
            if item.is_dir():
                continue
            name = item.filename.replace("\\", "/")
            if "llama_cpp/lib/" in name:
                leaf_name = Path(name).name
                target_file = destination_dir / leaf_name
                with zf.open(item) as src, open(target_file, "wb") as dst:
                    shutil.copyfileobj(src, dst)
                count += 1
    return count


def _free_disk_bytes(target_dir: Path) -> int:
    try:
        usage = shutil.disk_usage(target_dir)
        return usage.free
    except Exception:
        return 10 * 1024 * 1024 * 1024


def _invalidate_hardware_cache() -> None:
    """Clear cached hardware probes in any loaded inference module."""
    # Avoid importing inference here because it imports gpu_manager at module load.
    for mod_name in ("inference", "backend.inference"):
        mod = sys.modules.get(mod_name)
        if mod is not None:
            mod.invalidate_hardware_cache()


def _download_and_install_locked(canonical_id: str, spec: dict) -> dict:
    """Download and verify a wheel archive, then extract libraries.

    The caller holds the download lock.
    """
    if _is_cancelled(canonical_id):
        status = get_package_status(canonical_id)
        status["state"] = "cancelled"
        PACKAGE_STATUS[canonical_id] = status
        return dict(status)

    pkg_dir = get_backends_dir() / canonical_id
    temp_dir = get_backends_dir() / f".tmp_{canonical_id}"

    total_bytes = spec["download_size_bytes"]
    extracted_needed = spec.get("extracted_size_bytes", total_bytes * 2)

    if _free_disk_bytes(get_backends_dir()) < (total_bytes + extracted_needed):
        PACKAGE_STATUS[canonical_id] = {
            "package": canonical_id,
            "state": "error",
            "bytes_done": 0,
            "bytes_total": total_bytes,
            "progress_pct": 0.0,
            "speed_mbps": 0.0,
            "error": "Insufficient disk space for GPU acceleration package.",
        }
        return dict(PACKAGE_STATUS[canonical_id])

    PACKAGE_STATUS[canonical_id] = {
        "package": canonical_id,
        "state": "downloading",
        "bytes_done": 0,
        "bytes_total": total_bytes,
        "progress_pct": 0.0,
        "speed_mbps": 0.0,
        "error": None,
    }

    temp_dir.mkdir(parents=True, exist_ok=True)
    part_archive = temp_dir / f"{canonical_id}.whl"

    try:
        digest = hashlib.sha256()
        req = urllib.request.Request(spec["url"], headers={"User-Agent": "Lexicon/1.0"})
        with urllib.request.urlopen(req, timeout=30) as resp:
            actual_total = int(resp.headers.get("Content-Length", total_bytes))
            PACKAGE_STATUS[canonical_id]["bytes_total"] = actual_total

            downloaded = 0
            chunk_size = 512 * 1024
            start_time = time.time()
            last_time = start_time
            bytes_since_last = 0

            with open(part_archive, "wb") as out_f:
                while True:
                    if _is_cancelled(canonical_id):
                        PACKAGE_STATUS[canonical_id]["state"] = "cancelled"
                        break

                    chunk = resp.read(chunk_size)
                    if not chunk:
                        break

                    out_f.write(chunk)
                    downloaded += len(chunk)
                    bytes_since_last += len(chunk)
                    digest.update(chunk)

                    now = time.time()
                    time_delta = now - last_time
                    if time_delta >= 0.2:
                        speed = (bytes_since_last / (1024 * 1024)) / time_delta
                        pct = (
                            round((downloaded / actual_total) * 100, 1)
                            if actual_total > 0
                            else 0.0
                        )
                        PACKAGE_STATUS[canonical_id]["bytes_done"] = downloaded
                        PACKAGE_STATUS[canonical_id]["progress_pct"] = min(99.0, pct)
                        PACKAGE_STATUS[canonical_id]["speed_mbps"] = round(speed * 8, 2)
                        last_time = now
                        bytes_since_last = 0

        if _is_cancelled(canonical_id):
            shutil.rmtree(temp_dir, ignore_errors=True)
            PACKAGE_STATUS[canonical_id]["state"] = "cancelled"
            return dict(PACKAGE_STATUS[canonical_id])

        _verify_sha256(
            str(spec.get("name") or canonical_id),
            str(spec.get("sha256") or ""),
            digest.hexdigest(),
        )

        PACKAGE_STATUS[canonical_id]["state"] = "extracting"
        PACKAGE_STATUS[canonical_id]["progress_pct"] = 99.0

        # Check CUDA runtime files before wheel extraction so a failed
        # companion ZIP leaves no package DLLs behind.
        if canonical_id == "cuda" and sys.platform == "win32":
            ensure_cuda_dependencies(pkg_dir)

        pkg_dir.mkdir(parents=True, exist_ok=True)
        _extract_whl_libraries(part_archive, pkg_dir)
        shutil.rmtree(temp_dir, ignore_errors=True)

        if _is_cancelled(canonical_id):
            PACKAGE_STATUS[canonical_id]["state"] = "cancelled"
            return dict(PACKAGE_STATUS[canonical_id])

        set_preferred_backend(canonical_id)

        PACKAGE_STATUS[canonical_id]["state"] = "ready"
        PACKAGE_STATUS[canonical_id]["bytes_done"] = downloaded
        PACKAGE_STATUS[canonical_id]["progress_pct"] = 100.0
        PACKAGE_STATUS[canonical_id]["speed_mbps"] = 0.0

        # Update environment to prioritize the newly installed package
        configure_engine_library_path(has_nvidia=(canonical_id == "cuda"))
        _invalidate_hardware_cache()

    except RuntimeError as exc:
        shutil.rmtree(temp_dir, ignore_errors=True)
        if _is_cancelled(canonical_id):
            PACKAGE_STATUS[canonical_id]["state"] = "cancelled"
            return dict(PACKAGE_STATUS[canonical_id])
        PACKAGE_STATUS[canonical_id]["state"] = "error"
        PACKAGE_STATUS[canonical_id]["error"] = str(exc)
    except zipfile.BadZipFile:
        shutil.rmtree(temp_dir, ignore_errors=True)
        if _is_cancelled(canonical_id):
            PACKAGE_STATUS[canonical_id]["state"] = "cancelled"
            return dict(PACKAGE_STATUS[canonical_id])
        PACKAGE_STATUS[canonical_id]["state"] = "error"
        PACKAGE_STATUS[canonical_id]["error"] = (
            "The downloaded package archive is invalid. Try again."
        )
    except Exception:
        shutil.rmtree(temp_dir, ignore_errors=True)
        if _is_cancelled(canonical_id):
            PACKAGE_STATUS[canonical_id]["state"] = "cancelled"
            return dict(PACKAGE_STATUS[canonical_id])
        PACKAGE_STATUS[canonical_id]["state"] = "error"
        PACKAGE_STATUS[canonical_id]["error"] = (
            "Could not install the package. Check the network connection "
            "and disk space, then try again."
        )

    return dict(PACKAGE_STATUS[canonical_id])


def download_and_install_package(package_id: str) -> dict:
    """Stream download wheel archive and extract shared libraries synchronously."""
    canonical_id, spec = _require_platform_spec(package_id)

    with _DOWNLOAD_LOCKS[canonical_id]:
        reset_cancellation(canonical_id)
        return _download_and_install_locked(canonical_id, spec)


def start_package_download_async(package_id: str) -> dict:
    """Initiate package installation in a background thread."""
    canonical_id, spec = _require_platform_spec(package_id)
    lock = _DOWNLOAD_LOCKS[canonical_id]

    with _START_LOCKS[canonical_id]:
        if not lock.acquire(blocking=False):
            return get_package_status(canonical_id)

        handoff_to_worker = False
        try:
            status = get_package_status(canonical_id)
            if status.get("state") in ("downloading", "extracting"):
                return status

            reset_cancellation(canonical_id)
            total_bytes = spec.get("download_size_bytes", 0)
            PACKAGE_STATUS[canonical_id] = {
                "package": canonical_id,
                "state": "downloading",
                "bytes_done": 0,
                "bytes_total": total_bytes,
                "progress_pct": 1.0,
                "speed_mbps": 0.0,
                "error": None,
            }
            snapshot = dict(PACKAGE_STATUS[canonical_id])

            def _run_locked_worker() -> None:
                try:
                    _download_and_install_locked(canonical_id, spec)
                finally:
                    lock.release()

            thread = threading.Thread(
                target=_run_locked_worker,
                daemon=True,
                name=f"GpuPackageWorker-{canonical_id}",
            )
            thread.start()
            handoff_to_worker = True
            return snapshot
        finally:
            if not handoff_to_worker:
                lock.release()


def _cleanup_trash_directories(base_dir: Path) -> None:
    """Remove lingering trash directories after file locks clear."""
    try:
        for item in base_dir.glob(".trash_*"):
            if item.is_dir():
                shutil.rmtree(item, ignore_errors=True)
    except Exception:
        pass


def uninstall_package(package_id: str) -> bool:
    """Delete package directory and reset active path."""
    canonical_id, spec = _require_package_spec(package_id)
    # Signal any active download to stop before waiting on the package lock.
    with _CANCEL_LOCK:
        _CANCELLED_PACKAGES.add(canonical_id)

    with _DOWNLOAD_LOCKS[canonical_id]:
        pkg_dir = get_backends_dir() / canonical_id
        if pkg_dir.exists():
            try:
                shutil.rmtree(pkg_dir)
            except Exception:
                # On Windows, locked binaries cannot be deleted while loaded.
                # We rename the directory to a hidden trash folder so detection
                # immediately reports False, then attempt background removal.
                trash_dir = get_backends_dir() / f".trash_{canonical_id}_{int(time.time())}"
                try:
                    if trash_dir.exists():
                        shutil.rmtree(trash_dir, ignore_errors=True)
                    pkg_dir.rename(trash_dir)
                    shutil.rmtree(trash_dir, ignore_errors=True)
                except Exception:
                    shutil.rmtree(pkg_dir, ignore_errors=True)

        _cleanup_trash_directories(get_backends_dir())

        curr_pref = get_preferred_backend()
        if curr_pref == canonical_id:
            set_preferred_backend(None)

        reset_cancellation(canonical_id)
        _invalidate_hardware_cache()
        PACKAGE_STATUS[canonical_id] = {
            "package": canonical_id,
            "state": "idle",
            "bytes_done": 0,
            "bytes_total": spec.get("download_size_bytes", 0),
            "progress_pct": 0.0,
            "speed_mbps": 0.0,
            "error": None,
        }
        return not pkg_dir.exists()
