"""Sidecar entry point for the packaged Lexicon build (runs inside Tauri).

Tauri launches this frozen executable as a sidecar. It boots the FastAPI/
uvicorn server on localhost:8000, points LanguageTool at the bundled JRE via
LEXICON_JAVA_HOME, and keeps running until the Tauri app exits (which kills the
sidecar). Unlike the standalone desktop launcher, this does NOT open a browser
— the Tauri WebView is the UI and loads the built frontend directly.
"""

import os
import signal

HOST = os.environ.get("LEXICON_HOST", "127.0.0.1")
PORT = int(os.environ.get("LEXICON_PORT", "8000"))


def _java_home_in_dir(home: str) -> str | None:
    """Return the Java home inside home when a java binary exists."""
    if not home:
        return None
    if home.startswith("\\\\?\\") or home.startswith("//?/"):
        home = home[4:]
    java_name = "java.exe" if os.name == "nt" else "java"
    if os.path.isfile(os.path.join(home, "bin", java_name)):
        return home
    mac_home = os.path.join(home, "Contents", "Home")
    if os.path.isfile(os.path.join(mac_home, "bin", java_name)):
        return mac_home
    return None


def _resolve_jre_dir(base_dir: str) -> str | None:
    """Locate the bundled JRE relative to the frozen sidecar.

    tauri.conf.json ships ``jre`` and ``lexicon-backend`` as sibling resources,
    so the JRE normally sits one level *above* this executable, not beside it.
    """
    if base_dir.startswith("\\\\?\\"):
        base_dir = base_dir[4:]
    elif base_dir.startswith("//?/"):
        base_dir = base_dir[4:]
    candidates = (
        os.path.join(base_dir, "jre"),
        os.path.join(os.path.dirname(base_dir), "jre"),
    )
    for candidate in candidates:
        resolved = _java_home_in_dir(candidate)
        if resolved:
            return resolved
    return None


def _apply_bundled_env(base_dir: str) -> None:
    """Set Java and LanguageTool environment variables from bundled resources."""
    jre_dir = _resolve_jre_dir(base_dir)
    if jre_dir:
        for env_key in ("LEXICON_JAVA_HOME", "JAVA_HOME"):
            if not _java_home_in_dir(os.environ.get(env_key, "").strip()):
                os.environ[env_key] = jre_dir
    current_lt = os.environ.get("LEXICON_LT_DIR", "").strip()
    if current_lt and os.path.isfile(os.path.join(current_lt, "languagetool-server.jar")):
        return
    lt_dir = os.path.join(base_dir, "lt")
    engine_candidates = [lt_dir]
    if os.path.isdir(lt_dir):
        engine_candidates.extend(
            os.path.join(lt_dir, name)
            for name in sorted(os.listdir(lt_dir))
            if name.startswith("LanguageTool-")
        )
    for candidate in engine_candidates:
        if os.path.isfile(os.path.join(candidate, "languagetool-server.jar")):
            os.environ["LEXICON_LT_DIR"] = candidate
            break


if getattr(os.sys, "frozen", False):
    _apply_bundled_env(os.path.dirname(os.sys.executable))


def main():
    import uvicorn

    from main import app

    config = uvicorn.Config(
        app,
        host=HOST,
        port=PORT,
        log_level="info",
        log_config=None,
    )
    server = uvicorn.Server(config)
    app.state.server = server

    # Exit cleanly on SIGTERM (Tauri sends this when the window closes).
    def _handle_term(*_):
        server.should_exit = True

    signal.signal(signal.SIGTERM, _handle_term)

    try:
        server.run()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
