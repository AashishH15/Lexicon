"""Tests for pinned model revisions and SHA-256 verification."""

import re
import sys
from pathlib import Path

import pytest

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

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
    monkeypatch.setattr(model_manager, "_parallel_chunk_download", capture_url)

    with pytest.raises(StopDownload):
        model_manager._stream_download(key)

    revision = EXPECTED_PINS[key][0]
    spec = MODELS[key]
    assert len(urls) == 1
    assert urls[0].endswith(f"/{spec['repo_id']}/resolve/{revision}/{spec['filename']}")
