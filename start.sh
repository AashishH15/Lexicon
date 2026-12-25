#!/usr/bin/env bash
# Lexicon quick start — installs both sides (if needed) and launches them.
# macOS / Linux. Requires: Python 3, pip, Node.js + npm, and Java 17+.
set -e

cd "$(dirname "$0")"

echo "== Lexicon quick start =="

# --- Backend ---
if [ ! -d "backend/venv" ]; then
  echo ">> Setting up Python backend (venv)..."
  python3 -m venv backend/venv
  # shellcheck disable=SC1091
  source backend/venv/bin/activate
  # Remove the venv on failure. The next run skips setup when the folder exists.
  pip install --require-hashes -r backend/requirements.txt || {
    status=$?
    rm -rf backend/venv
    echo "Python dependency setup failed. The incomplete backend/venv was removed." >&2
    exit "$status"
  }
else
  source backend/venv/bin/activate
fi

if [ ! -f "backend/lt/LanguageTool-6.8/languagetool-server.jar" ]; then
  echo ">> Installing the official LanguageTool 6.8 engine..."
  python backend/install_languagetool.py
fi

echo ">> Starting backend on http://localhost:8000 ..."
(cd backend && LEXICON_DEV_ORIGINS=1 exec uvicorn main:app --reload --port 8000) &
BACKEND_PID=$!

# --- Frontend ---
if [ ! -d "frontend/node_modules" ]; then
  echo ">> Installing frontend deps (npm install)..."
  (cd frontend && npm install)
fi

echo ">> Starting frontend on http://localhost:5173 ..."
(cd frontend && npm run dev) &
FRONTEND_PID=$!

echo ""
echo "Lexicon is starting:"
echo "  App:      http://localhost:5173"
echo "  API:      http://localhost:8000"
echo "  LanguageTool: backend/lt/LanguageTool-6.8"
echo "Press Ctrl+C to stop both."

trap 'kill $BACKEND_PID $FRONTEND_PID 2>/dev/null' EXIT INT TERM
wait
