import hashlib
import io
import os
import sys
from pathlib import Path
from unittest.mock import MagicMock, patch

import pytest

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import ai_prefs  # noqa: E402
import gpu_manager  # noqa: E402
import inference  # noqa: E402


@pytest.fixture(autouse=True)
def _reset_hardware_cache():
    """Clear cached static hardware probes between tests."""
    inference.invalidate_hardware_cache()
    yield
    inference.invalidate_hardware_cache()


def test_detect_gpu_hardware_with_nvidia_smi():
    mock_run = MagicMock()
    mock_run.returncode = 0
    mock_run.stdout = "NVIDIA GeForce RTX 4070 SUPER, 12282\n"

    with patch("shutil.which", return_value="C:\\Windows\\System32\\nvidia-smi.exe"):
        with patch("subprocess.run", return_value=mock_run):
            info = inference.detect_gpu_hardware()
            assert info["has_gpu"] is True
            assert info["gpu_name"] == "NVIDIA GeForce RTX 4070 SUPER"
            assert round(info["vram_gb"], 1) == 12.0


def test_detect_gpu_hardware_without_gpu():
    with patch("shutil.which", return_value=None):
        with patch.object(
            inference,
            "detect_all_accelerators",
            return_value={"dedicated": [], "integrated": [], "npu": []},
        ):
            info = inference.detect_gpu_hardware()
            assert info["has_gpu"] is False
            assert info["gpu_name"] is None
            assert info["vram_gb"] in (None, 0.0)


def test_get_hardware_diagnostics():
    diag = inference.get_hardware_diagnostics()
    assert "cpu" in diag
    assert "memory" in diag
    assert "gpu" in diag
    assert "accelerators" in diag
    assert "dedicated" in diag["accelerators"]
    assert "integrated" in diag["accelerators"]
    assert "npu" in diag["accelerators"]
    assert isinstance(diag["accelerators"]["dedicated"], list)
    assert isinstance(diag["accelerators"]["integrated"], list)
    assert isinstance(diag["accelerators"]["npu"], list)
    assert "recommended_tier" in diag
    assert isinstance(diag["cpu"]["compatible"], bool)
    assert isinstance(diag["cpu"]["features"], list)
    assert diag["cpu"]["arch"]
    assert diag["memory"]["ram_gb"] > 0


def test_detect_all_accelerators_windows_mock():
    mock_gpus_json = """[
        {
            "Name": "Parsec Virtual Display Adapter",
            "AdapterRAM": null,
            "PNPDeviceID": "ROOT\\\\DISPLAY\\\\0000"
        },
        {
            "Name": "NVIDIA GeForce RTX 4070 SUPER",
            "AdapterRAM": 4293918720,
            "PNPDeviceID": "PCI\\\\VEN_10DE&DEV_2783"
        },
        {
            "Name": "AMD Radeon(TM) Graphics",
            "AdapterRAM": 536870912,
            "PNPDeviceID": "PCI\\\\VEN_1002&DEV_13C0"
        },
        {
            "Name": "Intel(R) Arc(TM) A770 Graphics",
            "AdapterRAM": 4293918720,
            "PNPDeviceID": "PCI\\\\VEN_8086&DEV_5690"
        }
    ]"""

    mock_npus_json = """[
        {
            "Name": "Intel(R) AI Boost",
            "PNPClass": "ComputeAccelerator",
            "DeviceID": "PCI\\\\VEN_8086&DEV_7D1D",
            "Manufacturer": "Intel Corporation"
        },
        {
            "Name": "USB Input Device",
            "PNPClass": "HIDClass",
            "DeviceID": "USB\\\\VID_048D",
            "Manufacturer": "Generic"
        }
    ]"""

    def mock_subprocess_run(cmd, *args, **kwargs):
        cmd_str = " ".join(cmd) if isinstance(cmd, list) else str(cmd)
        result = MagicMock()
        result.returncode = 0
        if "Win32_VideoController" in cmd_str:
            result.stdout = mock_gpus_json
        elif "Win32_PnPEntity" in cmd_str:
            result.stdout = mock_npus_json
        else:
            result.stdout = ""
        return result

    with patch("sys.platform", "win32"):
        with patch("subprocess.run", side_effect=mock_subprocess_run):
            with patch.object(
                inference,
                "_query_nvidia_gpu",
                return_value={
                    "count": 1,
                    "name": "NVIDIA GeForce RTX 4070 SUPER",
                    "vram_gb": 12.0,
                    "backend": "CUDA",
                    "cuda_available": True,
                },
            ):
                res = inference.detect_all_accelerators()
                assert len(res["dedicated"]) == 2  # NVIDIA and Intel Arc dGPU
                assert len(res["integrated"]) == 1  # AMD Radeon(TM) Graphics
                assert len(res["npu"]) == 1  # Intel(R) AI Boost (USB Input filtered out)

                nvidia = next(d for d in res["dedicated"] if d["vendor"] == "NVIDIA")
                assert nvidia["name"] == "NVIDIA GeForce RTX 4070 SUPER"
                assert nvidia["vram_gb"] == 12.0  # High-precision VRAM from nvidia-smi
                assert nvidia["supported"] is True

                amd = res["integrated"][0]
                assert amd["name"] == "AMD Radeon(TM) Graphics"
                assert amd["vendor"] == "AMD"

                npu = res["npu"][0]
                assert npu["name"] == "Intel(R) AI Boost"
                assert npu["vendor"] == "Intel"


def test_pick_adapter_vram_bytes_uses_registry_when_wmi_hits_4gb_ceiling():
    """WMI AdapterRAM is uint32. A 16 GB AMD/Intel card reports ~4 GB."""
    wmi_capped = 4293918720  # ~3.99 GiB, the typical truncated WMI value
    registry_16gb = 16 * (1024**3)
    assert inference.pick_adapter_vram_bytes(wmi_capped, registry_16gb) == registry_16gb
    assert inference.pick_adapter_vram_bytes(2**32 - 1, registry_16gb) == registry_16gb
    intel_12gb = 12 * (1024**3)
    assert inference.pick_adapter_vram_bytes(wmi_capped, intel_12gb) == intel_12gb


def test_pick_adapter_vram_bytes_keeps_small_igpu_wmi():
    """iGPU AdapterRAM below the 4 GiB ceiling is not truncated. Keep it."""
    igpu_512mb = 536870912
    shared_guess = 8 * (1024**3)
    assert inference.pick_adapter_vram_bytes(igpu_512mb, shared_guess) == igpu_512mb
    assert inference.pick_adapter_vram_bytes(igpu_512mb, None) == igpu_512mb
    assert inference.pick_adapter_vram_bytes(igpu_512mb, 0) == igpu_512mb


def test_pick_adapter_vram_bytes_uses_registry_when_wmi_empty():
    registry_16gb = 16 * (1024**3)
    assert inference.pick_adapter_vram_bytes(None, registry_16gb) == registry_16gb
    assert inference.pick_adapter_vram_bytes(0, registry_16gb) == registry_16gb
    assert inference.pick_adapter_vram_bytes(None, None) == 0


def test_match_registry_vram_by_pnp_device_id():
    rows = [
        {
            "DriverDesc": "AMD Radeon RX 7800 XT",
            "MatchingDeviceId": r"PCI\VEN_1002&DEV_747E",
            "QwMemorySize": 17179869184,
        },
        {
            "DriverDesc": "AMD Radeon(TM) Graphics",
            "MatchingDeviceId": r"PCI\VEN_1002&DEV_13C0",
            "QwMemorySize": 536870912,
        },
    ]
    pnp = r"PCI\VEN_1002&DEV_747E&SUBSYS_23231043&REV_C1\4&1234&0&0008"
    assert (
        inference.match_registry_vram("AMD Radeon RX 7800 XT", pnp, rows)
        == 17179869184
    )
    assert (
        inference.match_registry_vram(
            "Some Other Name",
            r"PCI\VEN_1002&DEV_13C0&SUBSYS_00000000",
            rows,
        )
        == 536870912
    )
    assert inference.match_registry_vram("Unknown GPU", r"PCI\VEN_10DE&DEV_2783", rows) == 0


def test_detect_windows_amd_discrete_vram_from_registry():
    """A 16 GB AMD dGPU must not display the 4 GB WMI ceiling."""
    mock_payload = {
        "controllers": [
            {
                "Name": "AMD Radeon RX 7800 XT",
                "AdapterRAM": 4293918720,
                "PNPDeviceID": r"PCI\VEN_1002&DEV_747E&SUBSYS_23231043&REV_C1",
            }
        ],
        "registry": [
            {
                "DriverDesc": "AMD Radeon RX 7800 XT",
                "MatchingDeviceId": r"PCI\VEN_1002&DEV_747E",
                "QwMemorySize": 17179869184,
            }
        ],
        "npus": [],
    }

    def mock_subprocess_run(cmd, *args, **kwargs):
        cmd_str = " ".join(cmd) if isinstance(cmd, list) else str(cmd)
        result = MagicMock()
        result.returncode = 0
        result.stdout = (
            __import__("json").dumps(mock_payload)
            if "Win32_VideoController" in cmd_str
            else ""
        )
        return result

    with patch("sys.platform", "win32"):
        with patch("subprocess.run", side_effect=mock_subprocess_run):
            with patch.object(
                inference,
                "_query_nvidia_gpu",
                return_value={
                    "count": 0,
                    "name": None,
                    "vram_gb": 0.0,
                    "backend": "None",
                    "cuda_available": False,
                },
            ):
                res = inference.detect_all_accelerators()
                amd = next(d for d in res["dedicated"] if d["vendor"] == "AMD")
                assert amd["name"] == "AMD Radeon RX 7800 XT"
                assert amd["vram_gb"] == 16.0


def test_detect_windows_intel_arc_vram_from_registry():
    """Intel Arc hits the same 4 GB WMI ceiling as AMD dGPUs."""
    mock_payload = {
        "controllers": [
            {
                "Name": "Intel(R) Arc(TM) A770 Graphics",
                "AdapterRAM": 4293918720,
                "PNPDeviceID": r"PCI\VEN_8086&DEV_56A0&SUBSYS_00000000&REV_08",
            }
        ],
        "registry": [
            {
                "DriverDesc": "Intel(R) Arc(TM) A770 Graphics",
                "MatchingDeviceId": r"PCI\VEN_8086&DEV_56A0",
                "QwMemorySize": 17179869184,
            }
        ],
        "npus": [],
    }

    def mock_subprocess_run(cmd, *args, **kwargs):
        cmd_str = " ".join(cmd) if isinstance(cmd, list) else str(cmd)
        result = MagicMock()
        result.returncode = 0
        result.stdout = (
            __import__("json").dumps(mock_payload)
            if "Win32_VideoController" in cmd_str
            else ""
        )
        return result

    with patch("sys.platform", "win32"):
        with patch("subprocess.run", side_effect=mock_subprocess_run):
            with patch.object(
                inference,
                "_query_nvidia_gpu",
                return_value={
                    "count": 0,
                    "name": None,
                    "vram_gb": 0.0,
                    "backend": "None",
                    "cuda_available": False,
                },
            ):
                res = inference.detect_all_accelerators()
                intel = next(d for d in res["dedicated"] if d["vendor"] == "Intel")
                assert intel["vram_gb"] == 16.0


def test_ai_prefs_device_default_and_validation(tmp_path):
    prefs_file = tmp_path / "ai_prefs.json"
    with patch("ai_prefs.PREFS_PATH", str(prefs_file)):
        with patch("shutil.which", return_value="nvidia-smi"):
            prefs = ai_prefs.load_prefs()
            assert prefs["device"] == "gpu"
            assert prefs["limit_vram_offload"] is True

        with patch("shutil.which", return_value=None):
            cpu_prefs = ai_prefs.load_prefs()
            assert cpu_prefs["device"] == "cpu"

        saved = ai_prefs.save_prefs("bundled", "2b", device="cpu")
        assert saved["device"] == "cpu"

        loaded = ai_prefs.load_prefs()
        assert loaded["device"] == "cpu"
        assert loaded["limit_vram_offload"] is True

        with patch("shutil.which", return_value="nvidia-smi"):
            saved_invalid = ai_prefs.save_prefs("bundled", "2b", device="tpu")
            assert saved_invalid["device"] == "gpu"


def test_cpu_compatibility_uses_detected_flags():
    assert inference.cpu_is_compatible("arm64", ["arm64", "NEON"], True) is True
    assert inference.cpu_is_compatible("x86_64", ["x86_64", "AVX", "AVX2"], True) is True
    assert inference.cpu_is_compatible("x86_64", ["x86_64"], True) is False
    assert inference.cpu_is_compatible("x86_64", ["x86_64"], False) is True


def test_resolve_n_gpu_layers_caps_to_dedicated_vram():
    with patch("inference.is_engine_gpu_supported", return_value=True):
        assert inference.resolve_n_gpu_layers("2b", "cpu", True, vram_gb=12.0) == 0
        assert inference.resolve_n_gpu_layers("2b", "gpu", False, vram_gb=12.0) == -1
        assert inference.resolve_n_gpu_layers("2b", "gpu", True, vram_gb=12.0) == -1
        limited = inference.resolve_n_gpu_layers("quality", "gpu", True, vram_gb=12.0)
        assert 1 <= limited <= 63
        assert inference.resolve_n_gpu_layers("quality", "gpu", True, vram_gb=0) == 0


def test_bundled_backend_loads_with_device_layers(tmp_path):
    backend = inference.BundledBackend(model_key="2b")
    backend._path = lambda: str(tmp_path / "fake.gguf")
    backend.available = lambda: True

    captured_kwargs = {}

    def mock_llama(*args, **kwargs):
        captured_kwargs.update(kwargs)
        mock_instance = MagicMock()
        mock_instance.chat_handler = None
        mock_instance._chat_handlers = {}
        mock_instance.chat_format = "qwen"
        return mock_instance

    active_gpu = {"count": 1, "vram_gb": 12.0, "offload_supported": True}
    with (
        patch.dict("sys.modules", {"llama_cpp": MagicMock(Llama=mock_llama)}),
        # No model file exists here. test_model_integrity.py covers the digest check.
        patch("inference.verify_model_file", return_value=True),
        patch("inference.is_engine_gpu_supported", return_value=True),
        patch("inference.get_active_compute_gpu", return_value=active_gpu),
    ):
        with patch(
            "inference.load_prefs",
            return_value={"device": "gpu", "limit_vram_offload": False},
        ):
            backend._ensure_loaded()
            assert captured_kwargs.get("n_gpu_layers") == -1

        backend.unload()
        captured_kwargs.clear()

        with patch(
            "inference.load_prefs",
            return_value={"device": "cpu", "limit_vram_offload": True},
        ):
            backend._ensure_loaded()
            assert captured_kwargs.get("n_gpu_layers") == 0

        backend.unload()
        captured_kwargs.clear()

        with patch(
            "inference.load_prefs",
            return_value={"device": "gpu", "limit_vram_offload": True},
        ):
            with patch(
                "inference.resolve_n_gpu_layers",
                return_value=40,
            ) as resolve:
                backend.model_key = "quality"
                backend._ensure_loaded()
                assert captured_kwargs.get("n_gpu_layers") == 40
                resolve.assert_called_once()


def test_resolve_active_compute_gpu_nvidia_precedence():
    nv_info = {
        "count": 1,
        "name": "NVIDIA GeForce RTX 4070 SUPER",
        "vram_gb": 12.0,
        "backend": "CUDA",
        "device_id": 0,
        "cuda_available": True,
    }
    accelerators = {
        "dedicated": [
            {
                "name": "NVIDIA GeForce RTX 4070 SUPER",
                "vendor": "NVIDIA",
                "type": "dedicated",
                "vram_gb": 12.0,
                "supported": True,
            }
        ],
        "integrated": [
            {
                "name": "AMD Radeon(TM) Graphics",
                "vendor": "AMD",
                "type": "integrated",
                "vram_gb": 0.5,
                "supported": False,
            }
        ],
        "npu": [],
    }
    active = inference.resolve_active_compute_gpu(
        accelerators, nv_info, platform_name="win32", machine="AMD64"
    )
    assert active["vendor"] == "NVIDIA"
    assert active["backend"] == "CUDA"
    assert active["offload_supported"] is True
    assert active["vram_gb"] == 12.0


def test_resolve_active_compute_gpu_amd_discrete_vulkan():
    nv_info = {
        "count": 0,
        "name": None,
        "vram_gb": 0.0,
        "backend": "None",
        "device_id": 0,
        "cuda_available": False,
    }
    accelerators = {
        "dedicated": [
            {
                "name": "AMD Radeon RX 7800 XT",
                "vendor": "AMD",
                "type": "dedicated",
                "vram_gb": 16.0,
                "supported": False,
            }
        ],
        "integrated": [
            {
                "name": "AMD Radeon(TM) Graphics",
                "vendor": "AMD",
                "type": "integrated",
                "vram_gb": 0.5,
                "supported": False,
            }
        ],
        "npu": [],
    }
    active = inference.resolve_active_compute_gpu(
        accelerators, nv_info, platform_name="win32", machine="AMD64"
    )
    assert active["vendor"] == "AMD"
    assert active["name"] == "AMD Radeon RX 7800 XT"
    assert active["backend"] == "Vulkan"
    assert active["offload_supported"] is True
    assert active["vram_gb"] == 16.0


def test_resolve_active_compute_gpu_amd_integrated_vulkan():
    nv_info = {
        "count": 0,
        "name": None,
        "vram_gb": 0.0,
        "backend": "None",
        "device_id": 0,
        "cuda_available": False,
    }
    accelerators = {
        "dedicated": [],
        "integrated": [
            {
                "name": "AMD Radeon 780M",
                "vendor": "AMD",
                "type": "integrated",
                "vram_gb": 2.0,
                "supported": False,
            }
        ],
        "npu": [],
    }
    active = inference.resolve_active_compute_gpu(
        accelerators, nv_info, platform_name="win32", machine="AMD64"
    )
    assert active["vendor"] == "AMD"
    assert active["name"] == "AMD Radeon 780M"
    assert active["backend"] == "Vulkan"
    assert active["offload_supported"] is True
    assert active["vram_gb"] == 2.0


def test_resolve_active_compute_gpu_intel_arc_vulkan():
    nv_info = {
        "count": 0,
        "name": None,
        "vram_gb": 0.0,
        "backend": "None",
        "device_id": 0,
        "cuda_available": False,
    }
    accelerators = {
        "dedicated": [
            {
                "name": "Intel(R) Arc(TM) A770 Graphics",
                "vendor": "Intel",
                "type": "dedicated",
                "vram_gb": 16.0,
                "supported": False,
            }
        ],
        "integrated": [],
        "npu": [],
    }
    active = inference.resolve_active_compute_gpu(
        accelerators, nv_info, platform_name="win32", machine="AMD64"
    )
    assert active["vendor"] == "Intel"
    assert active["name"] == "Intel(R) Arc(TM) A770 Graphics"
    assert active["backend"] == "Vulkan"
    assert active["offload_supported"] is True
    assert active["vram_gb"] == 16.0


def test_resolve_active_compute_gpu_macos_metal():
    nv_info = {
        "count": 0,
        "name": None,
        "vram_gb": 0.0,
        "backend": "None",
        "device_id": 0,
        "cuda_available": False,
    }
    accelerators = {
        "dedicated": [],
        "integrated": [
            {
                "name": "Apple M-Series GPU",
                "vendor": "Apple",
                "type": "integrated",
                "supported": True,
            }
        ],
        "npu": [
            {
                "name": "Apple Neural Engine (ANE)",
                "vendor": "Apple",
                "type": "npu",
                "supported": False,
            }
        ],
    }
    active = inference.resolve_active_compute_gpu(
        accelerators, nv_info, platform_name="darwin", machine="arm64", ram_gb=32.0
    )
    assert active["vendor"] == "Apple"
    assert active["backend"] == "Metal"
    assert active["offload_supported"] is True
    assert active["vram_gb"] == 32.0


def test_resolve_n_gpu_layers_with_vulkan_active_gpu():
    vulkan_active = {
        "count": 1,
        "name": "AMD Radeon RX 7800 XT",
        "vendor": "AMD",
        "vram_gb": 16.0,
        "backend": "Vulkan",
        "offload_supported": True,
    }
    with patch("inference.get_active_compute_gpu", return_value=vulkan_active):
        with patch("inference.is_engine_gpu_supported", return_value=True):
            layers = inference.resolve_n_gpu_layers("quality", "gpu", limit_vram_offload=True)
            assert layers > 0


def test_resolve_n_gpu_layers_falls_back_when_engine_unsupported():
    vulkan_active = {
        "count": 1,
        "name": "AMD Radeon RX 7800 XT",
        "vendor": "AMD",
        "vram_gb": 16.0,
        "backend": "Vulkan",
        "offload_supported": True,
    }
    with patch("inference.get_active_compute_gpu", return_value=vulkan_active):
        with patch("inference.is_engine_gpu_supported", return_value=False):
            # When engine does not have GPU offload compiled, layers must be 0
            layers = inference.resolve_n_gpu_layers("quality", "gpu", limit_vram_offload=True)
            assert layers == 0


def test_get_hardware_diagnostics_unsupported_engine_demands_package():
    mock_nv = {
        "count": 1,
        "name": "NVIDIA GeForce RTX 4070 SUPER",
        "vram_gb": 12.0,
        "backend": "CUDA",
        "cuda_available": True,
    }
    with patch.object(inference, "_query_nvidia_gpu", return_value=mock_nv):
        with patch("inference.is_engine_gpu_supported", return_value=False):
            diag = inference.get_hardware_diagnostics()
            gpu = diag["gpu"]
            assert gpu["name"] == "NVIDIA GeForce RTX 4070 SUPER"
            assert gpu["engine_supported"] is False
            assert gpu["offload_supported"] is False
            assert gpu["cuda_available"] is False
            assert gpu["package_required"] == "cuda"


def test_get_hardware_diagnostics_supported_engine_activates_offload():
    mock_nv = {
        "count": 1,
        "name": "NVIDIA GeForce RTX 4070 SUPER",
        "vram_gb": 12.0,
        "backend": "CUDA",
        "cuda_available": True,
    }
    with patch.object(inference, "_query_nvidia_gpu", return_value=mock_nv):
        with patch("inference.is_engine_gpu_supported", return_value=True):
            diag = inference.get_hardware_diagnostics()
            gpu = diag["gpu"]
            assert gpu["name"] == "NVIDIA GeForce RTX 4070 SUPER"
            assert gpu["engine_supported"] is True
            assert gpu["offload_supported"] is True
            assert gpu["cuda_available"] is True
            assert gpu["package_required"] is None



def test_get_hardware_diagnostics_caches_static_probes_and_invalidates():
    mock_nv = {
        "count": 1,
        "name": "NVIDIA GeForce RTX 4070 SUPER",
        "vram_gb": 12.0,
        "backend": "CUDA",
        "device_id": 0,
        "cuda_available": True,
    }
    platform_probe_attr = {
        "win32": "_detect_windows_accelerators",
        "darwin": "_detect_macos_accelerators",
    }.get(sys.platform, "_detect_linux_accelerators")

    inference.invalidate_hardware_cache()
    with (
        patch.object(inference, "_query_nvidia_gpu", return_value=mock_nv) as nv_mock,
        patch.object(inference, platform_probe_attr) as plat_mock,
        patch.object(inference, "_cpu_name", return_value="Mock Ryzen 9") as cpu_mock,
        patch.object(
            inference,
            "detect_cpu_instruction_features",
            return_value=(["AVX", "AVX2"], True),
        ) as feat_mock,
        patch.object(inference, "is_engine_gpu_supported", return_value=True),
        patch.object(
            inference,
            "load_prefs",
            return_value={"device": "gpu", "limit_vram_offload": True},
        ),
        patch.object(gpu_manager, "get_available_packages", return_value=[]),
    ):
        diag1 = inference.get_hardware_diagnostics()
        diag2 = inference.get_hardware_diagnostics()

        assert diag1 == diag2
        assert nv_mock.call_count == 1
        assert plat_mock.call_count == 1
        assert cpu_mock.call_count == 1
        assert feat_mock.call_count == 1

        inference.invalidate_hardware_cache()
        diag3 = inference.get_hardware_diagnostics()

        assert diag3["cpu"]["name"] == "Mock Ryzen 9"
        assert nv_mock.call_count == 2
        assert plat_mock.call_count == 2
        assert cpu_mock.call_count == 2
        assert feat_mock.call_count == 2


def test_get_hardware_diagnostics_reflects_dynamic_prefs_while_cached():
    mock_nv = {
        "count": 1,
        "name": "NVIDIA GeForce RTX 4070 SUPER",
        "vram_gb": 12.0,
        "backend": "CUDA",
        "device_id": 0,
        "cuda_available": True,
    }
    inference.invalidate_hardware_cache()
    with (
        patch.object(inference, "_query_nvidia_gpu", return_value=mock_nv) as nv_mock,
        patch.object(
            inference,
            "detect_all_accelerators",
            return_value={
                "dedicated": [
                    {
                        "name": "NVIDIA GeForce RTX 4070 SUPER",
                        "vendor": "NVIDIA",
                        "type": "dedicated",
                        "vram_gb": 12.0,
                        "supported": True,
                        "active": True,
                    }
                ],
                "integrated": [],
                "npu": [],
            },
        ),
        patch.object(inference, "_cpu_name", return_value="Mock CPU") as cpu_mock,
        patch.object(
            inference,
            "detect_cpu_instruction_features",
            return_value=(["AVX2"], True),
        ),
        patch.object(
            inference,
            "is_engine_gpu_supported",
            side_effect=[True, False],
        ),
        patch.object(
            inference,
            "load_prefs",
            side_effect=[
                {"device": "gpu", "limit_vram_offload": True},
                {"device": "cpu", "limit_vram_offload": False},
            ],
        ),
        patch.object(gpu_manager, "get_available_packages", return_value=[]),
    ):
        diag1 = inference.get_hardware_diagnostics()
        diag2 = inference.get_hardware_diagnostics()

        assert diag1["device"] == "gpu"
        assert diag1["limit_vram_offload"] is True
        assert diag1["gpu"]["offload_supported"] is True
        assert diag1["gpu"]["package_required"] is None

        assert diag2["device"] == "cpu"
        assert diag2["limit_vram_offload"] is False
        assert diag2["gpu"]["offload_supported"] is False
        assert diag2["gpu"]["package_required"] == "cuda"

        assert nv_mock.call_count == 1
        assert cpu_mock.call_count == 1


def test_get_hardware_diagnostics_cache_isolates_caller_mutation():
    mock_nv = {
        "count": 0,
        "name": None,
        "vram_gb": 0.0,
        "backend": "None",
        "device_id": 0,
        "cuda_available": False,
    }
    inference.invalidate_hardware_cache()
    with (
        patch.object(inference, "_query_nvidia_gpu", return_value=mock_nv),
        patch.object(
            inference,
            "detect_all_accelerators",
            return_value={"dedicated": [], "integrated": [], "npu": []},
        ),
        patch.object(inference, "_cpu_name", return_value="Mock CPU"),
        patch.object(
            inference,
            "detect_cpu_instruction_features",
            return_value=(["AVX2"], True),
        ),
        patch.object(inference, "is_engine_gpu_supported", return_value=False),
        patch.object(inference, "load_prefs", return_value={"device": "cpu"}),
        patch.object(gpu_manager, "get_available_packages", return_value=[]),
    ):
        diag1 = inference.get_hardware_diagnostics()
        diag1["accelerators"]["dedicated"].append({"name": "Tampered"})
        diag1["cpu"]["features"].append("FAKE")

        diag2 = inference.get_hardware_diagnostics()
        assert diag2["accelerators"]["dedicated"] == []
        assert "FAKE" not in diag2["cpu"]["features"]


def test_gpu_summary_from_diagnostics_matches_detect_gpu_hardware():
    mock_nv = {
        "count": 1,
        "name": "NVIDIA GeForce RTX 4070 SUPER",
        "vram_gb": 12.0,
        "backend": "CUDA",
        "device_id": 0,
        "cuda_available": True,
    }
    inference.invalidate_hardware_cache()
    with (
        patch.object(inference, "_query_nvidia_gpu", return_value=mock_nv) as nv_mock,
        patch.object(
            inference,
            "detect_all_accelerators",
            return_value={"dedicated": [], "integrated": [], "npu": []},
        ),
        patch.object(inference, "_cpu_name", return_value="Mock CPU") as cpu_mock,
        patch.object(
            inference,
            "detect_cpu_instruction_features",
            return_value=(["AVX2"], True),
        ),
        patch.object(inference, "is_engine_gpu_supported", return_value=True),
        patch.object(inference, "load_prefs", return_value={"device": "gpu"}),
        patch.object(gpu_manager, "get_available_packages", return_value=[]),
    ):
        diag = inference.get_hardware_diagnostics()
        summary = inference.detect_gpu_hardware()

        assert inference.gpu_summary_from_diagnostics(diag) == summary
        assert nv_mock.call_count == 1
        assert cpu_mock.call_count == 1


def test_gpu_manager_install_and_uninstall_invalidate_hardware_cache(tmp_path):
    class DummyResp:
        def __init__(self, payload: bytes):
            self._buf = io.BytesIO(payload)
            self.headers = {"Content-Length": str(len(payload))}

        def read(self, size: int = -1) -> bytes:
            return self._buf.read(size)

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    mock_nv = {
        "count": 0,
        "name": None,
        "vram_gb": 0.0,
        "backend": "None",
        "device_id": 0,
        "cuda_available": False,
    }
    payload = b"dummy-whl-bytes"
    pkg_spec = {
        "id": "vulkan",
        "url": "https://example.invalid/vulkan.whl",
        "sha256": hashlib.sha256(payload).hexdigest(),
        "download_size_bytes": 16,
        "extracted_size_bytes": 32,
    }

    gpu_manager.PACKAGE_STATUS.clear()
    inference.invalidate_hardware_cache()
    try:
        with (
            patch.dict(os.environ, {"LEXICON_BACKENDS_DIR": str(tmp_path)}),
            patch.object(inference, "_query_nvidia_gpu", return_value=mock_nv) as nv_mock,
            patch.object(
                inference,
                "detect_all_accelerators",
                return_value={"dedicated": [], "integrated": [], "npu": []},
            ),
            patch.object(inference, "_cpu_name", return_value="Mock CPU"),
            patch.object(
                inference,
                "detect_cpu_instruction_features",
                return_value=(["AVX2"], True),
            ),
            patch.object(inference, "is_engine_gpu_supported", return_value=False),
            patch.object(inference, "load_prefs", return_value={"device": "cpu"}),
            patch("urllib.request.urlopen", return_value=DummyResp(payload)),
            patch.object(gpu_manager, "_extract_whl_libraries", return_value=1),
            patch.object(gpu_manager, "configure_engine_library_path"),
        ):
            inference.get_hardware_diagnostics()
            inference.get_hardware_diagnostics()
            assert nv_mock.call_count == 1

            status = gpu_manager._download_and_install_locked("vulkan", pkg_spec)
            assert status["state"] == "ready"
            inference.get_hardware_diagnostics()
            assert nv_mock.call_count == 2

            assert gpu_manager.uninstall_package("vulkan") is True
            inference.get_hardware_diagnostics()
            assert nv_mock.call_count == 3
    finally:
        gpu_manager.PACKAGE_STATUS.clear()
        inference.invalidate_hardware_cache()
