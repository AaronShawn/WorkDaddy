@echo off
rem ============================================================
rem  WorkDaddy one-click installer (top-level entry inside the extracted ZIP; double-click to run).
rem  Steps: copy to %LOCALAPPDATA%\Programs\WorkDaddy, clean legacy Run keys, create desktop shortcut,
rem        start the daemon and launch WorkBuddy with CDP enabled.
rem  Note: this add-on requires the WorkBuddy desktop client to be installed first.
rem        The required Node runtime is bundled in the package or managed by WorkBuddy
rem        (.workbuddy\binaries\node); users do not need to install Node.js manually.
rem
rem  Design: always resolve via "%~dp0" absolute paths and never cd into a relative directory,
rem        so double-clicking from any folder (even with nested scripts\scripts leftovers)
rem        only runs "scripts\install-win.ps1" beside this file with zero path ambiguity.
rem ============================================================
setlocal
chcp 65001 >nul 2>&1

rem ---------- 0) Locate the real package root (walk up past nested scripts folders) ----------
set "PKGROOT=%~dp0"
:locate_root
if exist "%PKGROOT%scripts\install-win.ps1" goto root_ok
rem If only the parent level has install-win.ps1, step one directory up and retry.
if exist "%PKGROOT%..\scripts\install-win.ps1" (
  for %%R in ("%PKGROOT%..") do set "PKGROOT=%%~fR\"
  goto locate_root
)
goto root_missing

:root_ok
echo Package root: %PKGROOT%

rem ---------- 1) Existence check (absolute paths, independent of cwd) ----------
if not exist "%PKGROOT%scripts\install-win.cmd"  goto root_missing
if not exist "%PKGROOT%scripts\install-win.ps1"  goto root_missing
if not exist "%PKGROOT%scripts\daemon.js"        goto root_missing

rem ---------- 2) Run installer via package root absolute path ----------
call "%PKGROOT%scripts\install-win.cmd"
goto :eof

:root_missing
echo.
echo ERROR: required installation files were not found.
echo Run this file from the top level of the extracted WorkDaddy zip.
echo The top level must contain Install-WorkDaddy.cmd and the scripts folder.
echo.
echo Expected: Install-WorkDaddy.cmd beside scripts\.
pause
exit /b 1
