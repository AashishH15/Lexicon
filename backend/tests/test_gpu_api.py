import sys
from pathlib import Path
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import gpu_manager  # noqa: E402
import inference  # noqa: E402
from main import app  # noqa: E402


@pytest.fixture
def client():
    with TestClient(app) as c:
        c.headers["Authorization"] = f"Bearer {app.state.auth_token}"
        yield c


def test_ai_gpu_packages_get(client):
    mock_diag = {
        "accelerators": {"dedicated": [], "integrated": [], "npu": []},
        "gpu": {
            "name": "NVIDIA GeForce RTX 4070 SUPER",
            "vendor": "NVIDIA",
            "backend": "CUDA",
            "cuda_available": False,
            "engine_supported": False,
            "offload_supported": False,
        },
    }
    with patch("main.get_hardware_diagnostics", return_value=mock_diag):
        with patch("gpu_manager.get_available_packages") as mock_pkgs:
            mock_pkgs.return_value = [
                {"id": "cuda", "name": "CUDA Pack", "installed": False, "recommended": True}
            ]
            resp = client.get("/ai/gpu/packages")
            assert resp.status_code == 200
            data = resp.json()
            assert "packages" in data
            assert len(data["packages"]) == 1
            assert data["packages"][0]["id"] == "cuda"
            assert data["engine_supported"] is False


def test_ai_gpu_packages_install(client):
    with patch("gpu_manager.start_package_download_async") as mock_start:
        mock_start.return_value = {
            "package": "cuda",
            "state": "downloading",
            "bytes_done": 0,
            "bytes_total": 500000000,
            "progress_pct": 0.0,
        }
        resp = client.post("/ai/gpu/packages/install", json={"package": "cuda"})
        assert resp.status_code == 200
        assert resp.json()["state"] == "downloading"
        mock_start.assert_called_once_with("cuda")


def test_ai_gpu_packages_install_returns_400_on_unsupported_platform(client):
    with patch(
        "gpu_manager.start_package_download_async",
        side_effect=ValueError("Package 'cuda' is not supported on this platform"),
    ):
        resp = client.post("/ai/gpu/packages/install", json={"package": "cuda"})
        assert resp.status_code == 400
        assert resp.json() == {"error": "unsupported_platform"}


def test_ai_gpu_packages_cancel(client):
    with patch("gpu_manager.cancel_package_download") as mock_cancel:
        mock_cancel.return_value = {"package": "cuda", "state": "cancelled"}
        resp = client.post("/ai/gpu/packages/cancel", json={"package": "cuda"})
        assert resp.status_code == 200
        assert resp.json()["state"] == "cancelled"
        mock_cancel.assert_called_once_with("cuda")


def test_ai_gpu_packages_uninstall(client):
    with patch("gpu_manager.uninstall_package", return_value=True) as mock_uninst:
        with patch("main.reload_bundled_engine") as mock_reload:
            resp = client.post("/ai/gpu/packages/uninstall", json={"package": "cuda"})
            assert resp.status_code == 200
            assert resp.json()["success"] is True
            mock_uninst.assert_called_once_with("cuda")
            mock_reload.assert_called_once()


def test_ai_gpu_packages_activate(client):
    with patch("gpu_manager.set_preferred_backend") as mock_pref:
        with patch("gpu_manager.configure_engine_library_path") as mock_conf:
            with patch("main.reload_bundled_engine") as mock_reload:
                resp = client.post("/ai/gpu/packages/activate", json={"package": "vulkan"})
                assert resp.status_code == 200
                assert resp.json()["active_package"] == "vulkan"
                mock_pref.assert_called_once_with("vulkan")
                mock_conf.assert_called_once()
                mock_reload.assert_called_once()


def test_ai_status_includes_active_gpu_download(client):
    download = {"package": "vulkan", "state": "downloading"}
    with patch("gpu_manager.active_package_download", return_value=download):
        resp = client.get("/ai/status")
        assert resp.status_code == 200
        data = resp.json()
        assert "active_gpu_download" in data
        assert data["active_gpu_download"] == download


@pytest.mark.parametrize(
    "endpoint",
    [
        "/ai/gpu/packages/install",
        "/ai/gpu/packages/cancel",
        "/ai/gpu/packages/uninstall",
        "/ai/gpu/packages/activate",
    ],
)
def test_ai_gpu_packages_rejects_unknown_or_traversal(client, endpoint):
    with (
        patch("main.save_prefs") as mock_save,
        patch("main.reload_bundled_engine") as mock_reload,
    ):
        resp = client.post(endpoint, json={"package": "../outside"})
        assert resp.status_code == 400
        assert resp.json() == {"error": "unknown_package"}
        mock_save.assert_not_called()
        mock_reload.assert_not_called()


def test_ai_gpu_packages_activate_accepts_cpu(client):
    with (
        patch("gpu_manager.set_preferred_backend") as mock_pref,
        patch("gpu_manager.configure_engine_library_path"),
        patch("main.reload_bundled_engine"),
    ):
        resp = client.post("/ai/gpu/packages/activate", json={"package": "cpu"})
        assert resp.status_code == 200
        assert resp.json()["active_package"] == "cpu"
        mock_pref.assert_called_once_with("cpu")



@pytest.fixture(autouse=True)
def _reset_hardware_cache():
    """Clear cached static hardware probes between tests."""
    inference.invalidate_hardware_cache()
    yield
    inference.invalidate_hardware_cache()


def test_ai_status_computes_hardware_diagnostics_once(client):
    sample_diag = {
        "cpu": {
            "name": "Mock CPU",
            "arch": "x86_64",
            "features": ["x86_64", "AVX2"],
            "compatible": True,
        },
        "memory": {"ram_gb": 32.0, "vram_gb": 12.0},
        "gpu": {
            "count": 1,
            "name": "NVIDIA GeForce RTX 4070 SUPER",
            "vendor": "NVIDIA",
            "vram_gb": 12.0,
            "backend": "CUDA",
            "device_id": 0,
            "cuda_available": True,
            "offload_supported": True,
            "engine_supported": True,
            "package_required": None,
            "available_packages": [],
        },
        "accelerators": {"dedicated": [], "integrated": [], "npu": []},
        "device": "gpu",
        "limit_vram_offload": True,
        "recommended_tier": "quality",
    }

    with (
        patch("main.get_hardware_diagnostics", return_value=sample_diag) as main_diag,
        patch(
            "inference.get_hardware_diagnostics",
            wraps=inference.get_hardware_diagnostics,
        ) as inf_diag,
    ):
        resp = client.get("/ai/status")
        assert resp.status_code == 200
        body = resp.json()
        assert main_diag.call_count == 1
        assert inf_diag.call_count == 0
        assert body["hardware"] == sample_diag
        assert body["gpu_info"] == inference.gpu_summary_from_diagnostics(sample_diag)


def test_gpu_package_endpoints_invalidate_hardware_cache(client):
    with (
        patch(
            "main.invalidate_hardware_cache",
            wraps=inference.invalidate_hardware_cache,
        ) as inv_mock,
        patch.object(gpu_manager, "uninstall_package", return_value=True),
        patch.object(gpu_manager, "set_preferred_backend"),
        patch.object(gpu_manager, "configure_engine_library_path"),
        patch("main.reload_bundled_engine"),
    ):
        resp_uninst = client.post("/ai/gpu/packages/uninstall", json={"package": "vulkan"})
        assert resp_uninst.status_code == 200
        assert inv_mock.call_count == 1

        resp_act = client.post("/ai/gpu/packages/activate", json={"package": "vulkan"})
        assert resp_act.status_code == 200
        assert inv_mock.call_count == 2
