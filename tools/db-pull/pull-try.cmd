@echo off
setlocal EnableExtensions DisableDelayedExpansion
rem pull-try.cmd  Read the last good nightly copy from Neon TRIAL (import-try branch) into CSV files (plan 60). Double-click.
rem Read only: the role nyc_reader can only read four views. Exit codes from pull.mjs: 0 DONE, 1 FAILED.
cd /d "%~dp0"
title NYC pull - TRIAL (import-try branch)
echo.
echo  NYC Explorer pull: TRIAL (import-try branch)
where node >nul 2>&1 || goto :nonode
for /f "tokens=1 delims=." %%v in ('node -p "process.versions.node"') do set "NODEMAJOR=%%v"
if %NODEMAJOR% LSS 20 goto :oldnode
if not defined NYC_READER_PW goto :nopw
if exist "node_modules\pg\package.json" goto :run
echo  First run: installing the helper package...
call npm ci --no-audit --no-fund
if errorlevel 1 goto :npmfail
:run
node pull.mjs try
if errorlevel 1 goto :failed
color 2F
echo.
echo  ==================================================
echo   DONE. Tell Claude it is done.
echo  ==================================================
goto :end
:failed
color 4F
echo.
echo  ==================================================
echo   FAILED. Nothing was written. Tell Claude.
echo  ==================================================
goto :end
:nonode
color 4F
echo  FAILED: Node.js is not installed or not found. Tell Claude.
goto :end
:oldnode
color 4F
echo  FAILED: Node.js 20 or newer is needed. Tell Claude.
goto :end
:nopw
color 4F
echo  FAILED: NYC_READER_PW is not set. Set it in "Edit environment variables for your account", then open a NEW window.
goto :end
:npmfail
color 4F
echo  FAILED: could not install the helper package. Tell Claude.
goto :end
:end
echo.
echo  You can close this window.
pause
endlocal
