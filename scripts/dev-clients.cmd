@echo off
setlocal

rem Launch several clients at once: one console window per client, closing the
rem window ends that client. Keep this file ASCII-only (see dev-client.cmd).

set "CLIENT_COUNT=%~1"
if "%CLIENT_COUNT%"=="--help" goto usage
if "%CLIENT_COUNT%"=="-h" goto usage
if "%CLIENT_COUNT%"=="2" goto run
if "%CLIENT_COUNT%"=="3" goto run

echo Usage: scripts\dev-clients.cmd ^<2^|3^>
exit /b 1

:usage
echo Usage: npm run dev:win:2 ^| npm run dev:win:3
echo Starts 2 or 3 clients, one console window each. Close a window to stop that client.
exit /b 0

:run
echo Starting %CLIENT_COUNT% clients, one console window each. Close a window to stop that client.
for /l %%i in (1,1,%CLIENT_COUNT%) do (
  start "pantry dev client %%i" cmd /k ""%~dp0dev-client.cmd" %%i"
  if %%i LSS %CLIENT_COUNT% timeout /t 1 /nobreak >nul
)
exit /b 0