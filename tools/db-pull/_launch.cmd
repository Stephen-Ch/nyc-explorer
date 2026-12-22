@echo off
setlocal EnableExtensions DisableDelayedExpansion
rem _launch.cmd  Shared by pull-try.cmd, pull-try-dry.cmd and pull-selftest.cmd (plan 60 part 2). Not for double-clicking.
rem  %1 = real | dry | selftest. Target is always try (the rehearsal). The password is asked every time with hidden
rem  input (stars), kept only in this window's environment, removed by node at once, and never printed or written.
cd /d "%~dp0"
set "MODE=%~1"
if /i "%MODE%"=="real" (set "TITLE=REAL PULL") else if /i "%MODE%"=="dry" (set "TITLE=DRY RUN, login off") else if /i "%MODE%"=="selftest" (set "TITLE=SELF-TEST, no database") else goto :badmode
title NYC pull - rehearsal - %TITLE%
echo.
echo  NYC Explorer pull: rehearsal (nyc-rehearsal project) - %TITLE%
where node >nul 2>&1 || goto :nonode
set "NODEMAJOR="
for /f "tokens=1 delims=." %%v in ('node -p "process.versions.node"') do set "NODEMAJOR=%%v"
if not defined NODEMAJOR goto :nonode
if %NODEMAJOR% LSS 20 goto :oldnode
if exist "node_modules\pg\package.json" goto :ask
echo  First run: installing the helper package...
call npm ci --no-audit --no-fund
if errorlevel 1 goto :npmfail
:ask
rem always ask, even if an old variable exists (review 2 m1)
set "NYC_READER_PW="
echo.
for /f usebackq^ delims^=^ eol^= %%p in (`powershell -NoProfile -Command "$s = Read-Host -AsSecureString ' Paste with Ctrl+V, then press Enter (you will see stars)'; $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s); try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) }"`) do set "NYC_READER_PW=%%p"
if not defined NYC_READER_PW goto :nopw
echo.
if /i "%MODE%"=="selftest" goto :selftest
node pull.mjs --check
if errorlevel 1 goto :nopw
echo.
choice /c G /n /m " Tell Claude READY. Press G only when Claude says GO: "
if not "%ERRORLEVEL%"=="1" goto :nogo
if /i "%MODE%"=="dry" (node pull.mjs try --dry) else (node pull.mjs try)
set "RC=%ERRORLEVEL%"
set "NYC_READER_PW="
if "%RC%"=="0" (color 2F) else (color 4F)
goto :end
:selftest
node pull.mjs --selftest
set "NYC_READER_PW="
goto :end
:badmode
echo  This file is not for double-clicking. Use pull-try-dry.cmd, pull-try.cmd or pull-selftest.cmd.
goto :end
:nonode
color 4F
echo.
echo  STOP node not found (Node.js is not installed). Tell Claude.
goto :end
:oldnode
color 4F
echo.
echo  STOP node too old (Node.js 20 or newer is needed). Tell Claude.
goto :end
:npmfail
color 4F
echo.
echo  STOP install failed (could not install the helper package). Tell Claude.
goto :end
:nopw
set "NYC_READER_PW="
color 4F
echo.
echo  STOP no password received. Close this window and tell Claude.
goto :end
:nogo
set "NYC_READER_PW="
color 4F
echo.
echo  STOP not started (G was not pressed). Tell Claude.
goto :end
:end
echo.
echo  Read Claude the last line above. Then you can close this window.
pause
endlocal
