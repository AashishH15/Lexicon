"""PyInstaller spec: freeze the Lexicon backend into an onedir bundle
(``dist/lexicon-backend/``) that Tauri ships as a *resource* and launches via
Rust's std::process::Command.

We use onedir (not --onefile) deliberately: the single-file "append payload to
exe" step is blocked in some sandboxed build environments (PermissionError on
_append_data_to_exe), which leaves a bootloader-only exe that can't find its
Python DLL. onedir keeps the launcher exe next to its ``_internal`` folder of
DLLs/modules, which is exactly what Tauri's resource_dir layout expects.

Native gotchas handled:
  * llama-cpp-python ships a compiled C extension; --collect-all pulls it in.
  * The LanguageTool Java engine is bundled in the onedir's lt/ folder.
    The JRE itself is bundled separately (resources/jre).
"""

import os
import re
import stat
import subprocess
import sys

block_cipher = None

entry = os.path.join(SPECPATH, "launcher.py")

# The bundled llama.cpp engine is available for the 64-bit and ARM64 builds.
# Windows has no 32-bit edition of Windows 11, and the native llama.cpp
# dependency is not a supported Windows x86 target, so that legacy build keeps
# proofreading available without claiming the optional AI engine is bundled.
include_llama = os.environ.get("LEXICON_INCLUDE_LLAMA", "true").lower() in (
    "1",
    "true",
    "yes",
)

hiddenimports = [
    "uvicorn",
    "uvicorn.logging",
    "uvicorn.loops",
    "uvicorn.loops.auto",
    "uvicorn.protocols",
    "uvicorn.protocols.http",
    "uvicorn.protocols.websockets",
    "uvicorn.lifespan",
    "huggingface_hub",
    "huggingface_hub._snapshot_download",
    "requests",
]

if include_llama:
    hiddenimports.append("llama_cpp")

a = Analysis(
    [entry],
    pathex=[SPECPATH],
    binaries=[],
    datas=[],
    hiddenimports=hiddenimports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=[
        "torch",
        "tensorflow",
        "scipy",
        "matplotlib",
    ],
    win_no_prefer_redirects=False,
    win_private_assemblies=False,
    cipher=block_cipher,
    noarchive=False,
)

# Collect native libraries and data for optional local AI into the bundle.
# Use collect_all and merge the results explicitly into Analysis.
# The Analysis.collect_all method can silently drop native DLLs.
# This PyInstaller version returns (datas, binaries, hiddenimports).
from PyInstaller.utils.hooks import collect_all

packages_to_collect = []
if include_llama:
    packages_to_collect.insert(0, "llama_cpp")

for pkg in packages_to_collect:
    results = collect_all(pkg)
    # collect_all returns (datas, binaries, hiddenimports) where datas/binaries
    # are 2-tuples of (src, dest_dir). PyInstaller's TOC needs 3-tuples
    # (dest, src, typecode), so normalize before merging into the Analysis.
    # Skip *.dist-info / *.egg-info directories, which collect_all sometimes
    # lists as data sources and PyInstaller rejects.
    datas, binaries, _hidden = results
    for src, dest_dir in datas:
        if os.path.isdir(src):
            continue
        dest = os.path.join(dest_dir, os.path.basename(src))
        a.datas.append((dest, src, "DATA"))
    for src, dest_dir in binaries:
        if os.path.isdir(src):
            continue
        dest = os.path.join(dest_dir, os.path.basename(src))
        a.binaries.append((dest, src, "BINARY"))

pyz = PYZ(a.pure, a.zipped_data, cipher=block_cipher)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name="lexicon-backend",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=True,
    console=False,
    icon=os.path.join(SPECPATH, "app_icon.ico")
    if os.path.exists(os.path.join(SPECPATH, "app_icon.ico"))
    else None,
)

coll = COLLECT(
    exe,
    a.binaries,
    a.zipfiles,
    a.datas,
    strip=False,
    upx=True,
    upx_exclude=[],
    name="lexicon-backend",
)


def _inspect_macho_rpaths(binary_path: str) -> tuple[set[str], bool]:
    """Return existing LC_RPATH entries and whether any load uses @rpath."""
    res = subprocess.run(
        ["otool", "-l", binary_path],
        capture_output=True,
        text=True,
        check=True,
    )
    rpaths: set[str] = set()
    needs_rpath = False
    section = ""
    load_cmds = {
        "cmd LC_LOAD_DYLIB",
        "cmd LC_LOAD_WEAK_DYLIB",
        "cmd LC_REEXPORT_DYLIB",
        "cmd LC_LOAD_UPWARD_DYLIB",
    }
    for raw_line in res.stdout.splitlines():
        line = raw_line.strip()
        if line.startswith("Load command "):
            section = ""
        elif line == "cmd LC_RPATH":
            section = "rpath"
        elif line in load_cmds:
            section = "load"
        elif section == "rpath" and line.startswith("path "):
            value = re.sub(r"\s+\(offset\s+\d+\)$", "", line[5:]).strip()
            if value:
                rpaths.add(value)
        elif section == "load" and line.startswith("name @rpath/"):
            needs_rpath = True
    return rpaths, needs_rpath


def _repair_macos_llama_rpaths(bundle_dir: str) -> None:
    """Restore @loader_path RPATH on bundled llama_cpp dylibs and verify load."""
    lib_dir = next(
        (
            candidate
            for candidate in (
                os.path.join(bundle_dir, "_internal", "llama_cpp", "lib"),
                os.path.join(bundle_dir, "llama_cpp", "lib"),
            )
            if os.path.isdir(candidate)
        ),
        None,
    )
    if not lib_dir:
        raise RuntimeError(f"Bundled llama_cpp library directory not found in {bundle_dir}.")

    libllama = os.path.join(lib_dir, "libllama.dylib")
    if not os.path.isfile(libllama):
        raise RuntimeError(f"Bundled libllama.dylib not found at {libllama}.")

    for entry in sorted(os.listdir(lib_dir)):
        if not entry.endswith(".dylib"):
            continue
        dylib_path = os.path.join(lib_dir, entry)
        if os.path.islink(dylib_path) or not os.path.isfile(dylib_path):
            continue
        rpaths, needs_rpath = _inspect_macho_rpaths(dylib_path)
        if "@loader_path" in rpaths:
            continue
        rewritten = next((r for r in sorted(rpaths) if r.startswith("@loader_path/..")), None)
        if not rewritten and not needs_rpath:
            continue

        mode = os.stat(dylib_path).st_mode
        if not (mode & stat.S_IWUSR):
            os.chmod(dylib_path, mode | stat.S_IWUSR)

        if rewritten:
            subprocess.run(
                ["install_name_tool", "-rpath", rewritten, "@loader_path", dylib_path],
                check=True,
            )
        else:
            subprocess.run(
                ["install_name_tool", "-add_rpath", "@loader_path", dylib_path],
                check=True,
            )
        subprocess.run(
            ["codesign", "--force", "--sign", "-", dylib_path],
            check=True,
        )

    clean_env = dict(os.environ)
    for var in ("DYLD_LIBRARY_PATH", "DYLD_FALLBACK_LIBRARY_PATH", "LLAMA_CPP_LIB_PATH"):
        clean_env.pop(var, None)
    subprocess.run(
        [sys.executable, "-c", "import ctypes, sys; ctypes.CDLL(sys.argv[1])", libllama],
        env=clean_env,
        check=True,
    )


if include_llama and sys.platform == "darwin":
    _repair_macos_llama_rpaths(os.path.join(DISTPATH, "lexicon-backend"))
