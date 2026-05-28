@echo off
setlocal

cd /d "%~dp0"

echo.
echo SAP Error/Dump Solver
echo =====================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js was not found in PATH.
  echo Please install Node.js 18 or later, then run this file again.
  echo.
  pause
  exit /b 1
)

if "%GEMINI_MODEL%"=="" set "GEMINI_MODEL=gemini-2.5-flash-lite"
if "%GEMINI_TIMEOUT_MS%"=="" set "GEMINI_TIMEOUT_MS=120000"

if "%GEMINI_API_KEY%"=="" (
  echo GEMINI_API_KEY is not set.
  set /p GEMINI_API_KEY=Paste your Google AI Studio API key: 
)

if "%GEMINI_API_KEY%"=="" (
  echo.
  echo GEMINI_API_KEY is required.
  pause
  exit /b 1
)

echo.
echo Model: %GEMINI_MODEL%
echo URL:   http://localhost:5173
echo.
echo Starting server...
echo Keep this window open while using the app.
echo.

npm.cmd start

echo.
echo Server stopped.
pause
