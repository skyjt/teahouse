@echo off
setlocal

rem Each client gets its own data dir and port pair; env vars still win.
rem Keep this file ASCII-only: cmd.exe decodes .cmd with the OEM codepage,
rem so UTF-8 Chinese here would corrupt parsing.

set "CLIENT_ID=%~1"
if "%CLIENT_ID%"=="--help" goto usage
if "%CLIENT_ID%"=="-h" goto usage
if "%CLIENT_ID%"=="1" goto id_ok
if "%CLIENT_ID%"=="2" goto id_ok
if "%CLIENT_ID%"=="3" goto id_ok

echo Usage: scripts\dev-client.cmd ^<1^|2^|3^>
exit /b 1

:usage
echo Usage: npm run dev:win:client1 ^(or scripts\dev-client.cmd ^<1^|2^|3^>^)
echo   client 1: %%TEMP%%\pantry-dev1, UDP 17878, TCP 17879
echo   client 2: %%TEMP%%\pantry-dev2, UDP 27878, TCP 27879
echo   client 3: %%TEMP%%\pantry-dev3, UDP 37878, TCP 37879
exit /b 0

:id_ok
cd /d "%~dp0.."

if not defined PANTRY_USER_DATA set "PANTRY_USER_DATA=%TEMP%\pantry-dev%CLIENT_ID%"
if not defined PANTRY_UDP_PORT set /a PANTRY_UDP_PORT=%CLIENT_ID%*10000+7878
if not defined PANTRY_TCP_PORT set /a PANTRY_TCP_PORT=%CLIENT_ID%*10000+7879

if defined PANTRY_PEERS goto launch
if "%CLIENT_ID%"=="1" set "PANTRY_PEERS=127.0.0.1:27878,127.0.0.1:37878"
if "%CLIENT_ID%"=="2" set "PANTRY_PEERS=127.0.0.1:17878,127.0.0.1:37878"
if "%CLIENT_ID%"=="3" set "PANTRY_PEERS=127.0.0.1:17878,127.0.0.1:27878"

:launch
echo [dev-client %CLIENT_ID%] userData=%PANTRY_USER_DATA% UDP=%PANTRY_UDP_PORT% TCP=%PANTRY_TCP_PORT% peers=%PANTRY_PEERS%
call npm run dev
exit /b %ERRORLEVEL%