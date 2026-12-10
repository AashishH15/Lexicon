"""Tests for macOS llama_cpp RPATH repair inside lexicon.spec."""

import sys
import types
from pathlib import Path

import pytest

SPEC_PATH = Path(__file__).resolve().parents[1] / "lexicon.spec"


def _exec_spec(monkeypatch, tmp_path, *, platform_name, include_llama="true", subproc_handler=None):
    dist_dir = tmp_path / "dist"
    spec_source = SPEC_PATH.read_text(encoding="utf-8")

    fake_hooks = types.ModuleType("PyInstaller.utils.hooks")
    fake_hooks.collect_all = lambda _pkg: ([], [], [])
    fake_utils = types.ModuleType("PyInstaller.utils")
    fake_utils.hooks = fake_hooks
    fake_pyinstaller = types.ModuleType("PyInstaller")
    fake_pyinstaller.utils = fake_utils

    monkeypatch.setitem(sys.modules, "PyInstaller", fake_pyinstaller)
    monkeypatch.setitem(sys.modules, "PyInstaller.utils", fake_utils)
    monkeypatch.setitem(sys.modules, "PyInstaller.utils.hooks", fake_hooks)
    monkeypatch.setattr(sys, "platform", platform_name)
    monkeypatch.setenv("LEXICON_INCLUDE_LLAMA", include_llama)

    if subproc_handler is not None:
        import subprocess

        monkeypatch.setattr(subprocess, "run", subproc_handler)

    class DummyAnalysis:
        def __init__(self, *_args, **_kwargs):
            self.pure = []
            self.zipped_data = None
            self.scripts = []
            self.binaries = []
            self.zipfiles = []
            self.datas = []

    spec_globals = {
        "__file__": str(SPEC_PATH),
        "SPECPATH": str(SPEC_PATH.parent),
        "DISTPATH": str(dist_dir),
        "Analysis": DummyAnalysis,
        "PYZ": lambda *_args, **_kwargs: object(),
        "EXE": lambda *_args, **_kwargs: object(),
        "COLLECT": lambda *_args, **_kwargs: object(),
    }
    exec(compile(spec_source, str(SPEC_PATH), "exec"), spec_globals)
    return dist_dir, spec_globals


def test_macos_spec_repairs_llama_rpaths_resigns_and_verifies(monkeypatch, tmp_path):
    lib_dir = tmp_path / "dist" / "lexicon-backend" / "_internal" / "llama_cpp" / "lib"
    lib_dir.mkdir(parents=True)
    libllama = lib_dir / "libllama.dylib"
    libggml = lib_dir / "libggml.0.dylib"
    libbase = lib_dir / "libggml-base.0.dylib"
    for path in (libllama, libggml, libbase):
        path.write_bytes(b"macho")

    calls = []

    class Completed:
        def __init__(self, stdout=""):
            self.stdout = stdout
            self.returncode = 0

    def fake_run(cmd, **kwargs):
        calls.append((list(cmd), kwargs))
        if cmd[0] == "otool" and cmd[1] == "-l":
            target = Path(cmd[2]).name
            if target in ("libllama.dylib", "libggml.0.dylib"):
                return Completed(
                    "Load command 15\n"
                    "          cmd LC_RPATH\n"
                    "      cmdsize 32\n"
                    "         path @loader_path/../.. (offset 12)\n"
                )
            return Completed(
                "Load command 4\n"
                "          cmd LC_ID_DYLIB\n"
                "         name @rpath/libggml-base.0.dylib (offset 24)\n"
                "Load command 5\n"
                "          cmd LC_LOAD_DYLIB\n"
                "         name /usr/lib/libSystem.B.dylib (offset 24)\n"
            )
        return Completed("")

    monkeypatch.setenv("DYLD_LIBRARY_PATH", "/stale/path")
    monkeypatch.setenv("LLAMA_CPP_LIB_PATH", "/stale/llama")

    _exec_spec(monkeypatch, tmp_path, platform_name="darwin", subproc_handler=fake_run)

    cmds = [cmd for cmd, _kwargs in calls]
    for target in (str(libggml), str(libllama)):
        assert ["install_name_tool", "-rpath", "@loader_path/../..", "@loader_path", target] in cmds
        assert ["codesign", "--force", "--sign", "-", target] in cmds

    # libggml-base has no @loader_path/../.. rewrite and must not be modified unnecessarily.
    assert not any(
        cmd[0] == "install_name_tool" and cmd[-1] == str(libbase)
        for cmd in cmds
    )

    verify_calls = [
        (cmd, kwargs)
        for cmd, kwargs in calls
        if cmd[0] == sys.executable
    ]
    assert len(verify_calls) == 1
    verify_cmd, verify_kwargs = verify_calls[0]
    assert verify_cmd[-1] == str(libllama)
    assert "DYLD_LIBRARY_PATH" not in verify_kwargs["env"]
    assert "LLAMA_CPP_LIB_PATH" not in verify_kwargs["env"]


def test_macos_spec_adds_loader_path_when_missing_entirely(monkeypatch, tmp_path):
    lib_dir = tmp_path / "dist" / "lexicon-backend" / "_internal" / "llama_cpp" / "lib"
    lib_dir.mkdir(parents=True)
    libllama = lib_dir / "libllama.dylib"
    libllama.write_bytes(b"macho")

    calls = []

    class Completed:
        def __init__(self, stdout=""):
            self.stdout = stdout
            self.returncode = 0

    def fake_run(cmd, **_kwargs):
        calls.append(list(cmd))
        if cmd[:2] == ["otool", "-l"]:
            return Completed(
                "Load command 12\n"
                "          cmd LC_LOAD_DYLIB\n"
                "         name @rpath/libggml.0.dylib (offset 24)\n"
            )
        return Completed("")

    _exec_spec(monkeypatch, tmp_path, platform_name="darwin", subproc_handler=fake_run)

    assert ["install_name_tool", "-add_rpath", "@loader_path", str(libllama)] in calls
    assert ["codesign", "--force", "--sign", "-", str(libllama)] in calls


def test_macos_spec_skips_rpath_rewrite_when_loader_path_already_exists(monkeypatch, tmp_path):
    lib_dir = tmp_path / "dist" / "lexicon-backend" / "_internal" / "llama_cpp" / "lib"
    lib_dir.mkdir(parents=True)
    libllama = lib_dir / "libllama.dylib"
    libllama.write_bytes(b"macho")

    calls = []

    class Completed:
        def __init__(self, stdout=""):
            self.stdout = stdout
            self.returncode = 0

    def fake_run(cmd, **_kwargs):
        calls.append(list(cmd))
        if cmd[:2] == ["otool", "-l"]:
            return Completed(
                "Load command 15\n"
                "          cmd LC_RPATH\n"
                "      cmdsize 32\n"
                "         path @loader_path (offset 12)\n"
            )
        return Completed("")

    _exec_spec(monkeypatch, tmp_path, platform_name="darwin", subproc_handler=fake_run)

    assert not any(cmd[0] in ("install_name_tool", "codesign") for cmd in calls)
    assert any(cmd[0] == sys.executable and cmd[-1] == str(libllama) for cmd in calls)


@pytest.mark.parametrize(
    ("platform_name", "include_llama"),
    [
        ("win32", "true"),
        ("linux", "true"),
        ("darwin", "false"),
    ],
)
def test_non_macos_or_excluded_llama_skips_rpath_repair(
    monkeypatch, tmp_path, platform_name, include_llama
):
    calls = []

    def fake_run(cmd, **_kwargs):
        calls.append(list(cmd))

    _exec_spec(
        monkeypatch,
        tmp_path,
        platform_name=platform_name,
        include_llama=include_llama,
        subproc_handler=fake_run,
    )

    assert calls == []


def test_macos_spec_raises_when_libllama_missing(monkeypatch, tmp_path):
    lib_dir = tmp_path / "dist" / "lexicon-backend" / "_internal" / "llama_cpp" / "lib"
    lib_dir.mkdir(parents=True)

    with pytest.raises(RuntimeError, match="libllama.dylib"):
        _exec_spec(monkeypatch, tmp_path, platform_name="darwin")
