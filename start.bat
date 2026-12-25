@echo off
REM Lexicon quick start - installs both sides (if needed) and launches them.
REM Windows. Requires: Python 3, pip, Node.js + npm, and Java 17+.
setlocal

cd /d "%~dp0"

echo Lexicon quick start

set "SETUP_STATUS=0"
if not exist "backend\venv" call :setup_backend
if not "%SETUP_STATUS%"=="0" exit /b %SETUP_STATUS%
if exist "backend\venv" call backend\venv\Scripts\activate.bat

if not exist "backend\lt\LanguageTool-6.8\languagetool-server.jar" (
    echo Installing the official LanguageTool 6.8 engine...
    python backend\install_languagetool.py
    if errorlevel 1 (
        echo LanguageTool setup failed. See README.md for manual setup instructions.
        exit /b 1
    )
)

echo Starting backend on http://localhost:8000
start "Lexicon Backend" cmd /k "cd /d %~dp0backend & call venv\Scripts\activate.bat & set LEXICON_DEV_ORIGINS=1& uvicorn main:app --reload --port 8000"

if not exist "frontend\node_modules" call :setup_frontend

echo Starting frontend on http://localhost:5173
start "Lexicon Frontend" cmd /k "cd /d %~dp0frontend & npm run dev"

echo.
echo Lexicon is starting in separate windows:
echo   App:  http://localhost:5173
echo   API:  http://localhost:8000
echo   LanguageTool: backend\lt\LanguageTool-6.8
echo Close the two opened windows to stop.

REM Give the dev server a few seconds to boot, then open the app.
timeout /t 1 /nobreak >nul
start "" http://localhost:5173
goto :eof

:setup_backend
echo Setting up Python backend (venv)
py -m venv backend\venv
call backend\venv\Scripts\activate.bat
pip install --require-hashes -r backend\requirements.txt
if errorlevel 1 goto :setup_backend_failed
goto :eof

:setup_backend_failed
REM Remove the venv on failure. The next run skips setup when the folder exists.
set "SETUP_STATUS=%errorlevel%"
rmdir /s /q backend\venv
echo Python dependency setup failed. The incomplete backend\venv was removed.
exit /b %SETUP_STATUS%

:setup_frontend
echo Installing frontend deps (npm install)
cd frontend
call npm install
cd ..
goto :eof
