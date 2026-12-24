"""Tests for the root start.sh launcher script."""

import os
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]
START_SH = REPO_ROOT / "start.sh"


def _find_bash() -> str | None:
    """Locate a bash executable on Unix or Git for Windows."""
    found = shutil.which("bash")
    if found:
        return found
    for candidate in (
        Path(r"C:\Program Files\Git\bin\bash.exe"),
        Path(r"C:\Program Files\Git\usr\bin\bash.exe"),
    ):
        if candidate.is_file():
            return str(candidate)
    return None


def _write_lf(path: Path, text: str) -> None:
    """Write text with Unix LF line endings and owner-executable mode."""
    path.write_bytes(text.replace("\r\n", "\n").encode("utf-8"))
    path.chmod(0o755)


def test_start_sh_passes_bash_syntax_check(tmp_path):
    """start.sh must parse cleanly under bash -n."""
    bash = _find_bash()
    if bash is None:
        pytest.skip("bash executable is unavailable on this host")

    script_copy = tmp_path / "start.sh"
    _write_lf(script_copy, START_SH.read_text(encoding="utf-8"))
    result = subprocess.run(
        [bash, "-n", str(script_copy)],
        capture_output=True,
        text=True,
        timeout=15,
    )
    assert result.returncode == 0, result.stderr


def test_start_bat_sets_dev_origins_for_backend():
    """start.bat must enable local dev origins for the backend process."""
    content = (REPO_ROOT / "start.bat").read_text(encoding="utf-8")
    assert "set LEXICON_DEV_ORIGINS=1& uvicorn main:app" in content


def test_start_sh_launches_uvicorn_inside_backend_directory(tmp_path):
    """start.sh must start uvicorn in backend/ so main:app imports cleanly."""
    bash = _find_bash()
    if bash is None:
        pytest.skip("bash executable is unavailable on this host")

    workspace = tmp_path / "repo"
    backend_dir = workspace / "backend"
    (backend_dir / "venv" / "bin").mkdir(parents=True)
    (backend_dir / "lt" / "LanguageTool-6.8").mkdir(parents=True)
    (workspace / "frontend" / "node_modules").mkdir(parents=True)
    fake_bin = tmp_path / "fake_bin"
    fake_bin.mkdir()
    log_dir = tmp_path / "logs"
    log_dir.mkdir()

    _write_lf(workspace / "start.sh", START_SH.read_text(encoding="utf-8"))
    _write_lf(backend_dir / "main.py", "app = 'lexicon-backend'\n")
    _write_lf(backend_dir / "venv" / "bin" / "activate", ":\n")
    (backend_dir / "lt" / "LanguageTool-6.8" / "languagetool-server.jar").write_text(
        "",
        encoding="utf-8",
    )

    # Export args in an environment variable so python -c quoting stays intact.
    _write_lf(
        fake_bin / "uvicorn",
        "#!/usr/bin/env bash\n"
        'export LEXICON_UVICORN_ARGS="$*"\n'
        '"$LEXICON_TEST_PYTHON" -c "'
        "import os, pathlib, sys; "
        "log = pathlib.Path(os.environ['LEXICON_TEST_LOG_DIR']); "
        "(log / 'uvicorn.cwd').write_text(str(pathlib.Path.cwd().resolve()), encoding='utf-8'); "
        "(log / 'uvicorn.args').write_text(os.environ['LEXICON_UVICORN_ARGS'], encoding='utf-8'); "
        "sys.path.insert(0, ''); "
        "import main; "
        "(log / 'uvicorn.import').write_text(str(main.app), encoding='utf-8'); "
        "(log / 'uvicorn.dev_origins').write_text("
        "os.environ.get('LEXICON_DEV_ORIGINS', ''), encoding='utf-8')"
        '" 2>"$LEXICON_TEST_LOG_DIR/uvicorn.err" || true\n',
    )
    _write_lf(
        fake_bin / "npm",
        "#!/usr/bin/env bash\n"
        'export LEXICON_NPM_ARGS="$*"\n'
        '"$LEXICON_TEST_PYTHON" -c "'
        "import os, pathlib; "
        "log = pathlib.Path(os.environ['LEXICON_TEST_LOG_DIR']); "
        "(log / 'npm.cwd').write_text(str(pathlib.Path.cwd().resolve()), encoding='utf-8'); "
        "(log / 'npm.args').write_text(os.environ['LEXICON_NPM_ARGS'], encoding='utf-8')"
        '"\n',
    )

    env = os.environ.copy()
    env["PATH"] = f"{fake_bin}{os.pathsep}{env.get('PATH', '')}"
    env["LEXICON_TEST_PYTHON"] = sys.executable
    env["LEXICON_TEST_LOG_DIR"] = str(log_dir)

    result = subprocess.run(
        [bash, "./start.sh"],
        cwd=str(workspace),
        env=env,
        capture_output=True,
        text=True,
        timeout=20,
    )
    # start.sh runs `kill` on finished mock PIDs in its EXIT trap under `set -e`.
    assert result.returncode in (0, 1), result.stderr
    assert result.stderr == ""
    assert "Lexicon is starting:" in result.stdout

    uvicorn_cwd = Path((log_dir / "uvicorn.cwd").read_text(encoding="utf-8").strip())
    assert uvicorn_cwd == backend_dir.resolve()
    assert (log_dir / "uvicorn.err").read_text(encoding="utf-8") == ""
    assert (log_dir / "uvicorn.args").read_text(encoding="utf-8").strip() == (
        "main:app --reload --port 8000"
    )
    assert (log_dir / "uvicorn.import").read_text(encoding="utf-8").strip() == (
        "lexicon-backend"
    )
    assert (log_dir / "uvicorn.dev_origins").read_text(encoding="utf-8").strip() == "1"
    npm_cwd = Path((log_dir / "npm.cwd").read_text(encoding="utf-8").strip())
    assert npm_cwd == (workspace / "frontend").resolve()
    assert (log_dir / "npm.args").read_text(encoding="utf-8").strip() == "run dev"
