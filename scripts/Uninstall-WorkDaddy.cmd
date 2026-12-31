@echo off
rem ============================================================
rem  WorkDaddy one-click uninstaller (top-level entry inside the extracted ZIP; double-click to run).
rem  Steps: stop and verify the WorkDaddy lifecycle, remove login startup entries and desktop shortcuts,
rem        then remove the install folder (account backups in %APPDATA%\WorkDaddy are kept by default).
rem  Note: the uninstaller core only runs beside the installed folder to prevent accidental deletion.
rem        This entry locates the install folder and calls its scripts\uninstall-win.cmd.
rem  Design: always resolve via "%~dp0" absolute paths and never cd into a relative directory,
rem        symmetric with Install-WorkDaddy.cmd for safe double-click usage.
rem ============================================================
setlocal
chcp 65001 >nul 2>&1

rem ---------- 1) Confirm uninstall (destructive action, prevent mis-click) ----------
choice /C YN /M "Confirm uninstall? Account backup data will be kept"
if errorlevel 2 exit /b 0

rem ---------- 2) Resolve profile (from packaged profile-id.txt; default workbuddy-cn) ----------
set "PROFILE=workbuddy-cn"
if exist "%~dp0scripts\profile-id.txt" set /p PROFILE=<"%~dp0scripts\profile-id.txt"
if /I "%PROFILE%"=="workbuddy-ai" (
  set "PRODUCT_NAME=WorkDaddy AI"
) else (
  set "PRODUCT_NAME=WorkDaddy"
)

rem ---------- 3) Locate installed folder (same profile first, then other profile, then this folder) ----------
rem      Probe uninstall-win.ps1 to support legacy installs (1.1.5/1.1.6 shipped ps1 only).
set "APP_DIR="
if exist "%LOCALAPPDATA%\Programs\%PRODUCT_NAME%\scripts\uninstall-win.ps1" set "APP_DIR=%LOCALAPPDATA%\Programs\%PRODUCT_NAME%"
if not defined APP_DIR if exist "%LOCALAPPDATA%\Programs\WorkDaddy\scripts\uninstall-win.ps1" set "APP_DIR=%LOCALAPPDATA%\Programs\WorkDaddy"
if not defined APP_DIR if exist "%LOCALAPPDATA%\Programs\WorkDaddy AI\scripts\uninstall-win.ps1" set "APP_DIR=%LOCALAPPDATA%\Programs\WorkDaddy AI"
if not defined APP_DIR if exist "%~dp0scripts\uninstall-win.ps1" set "APP_DIR=%~dp0"

if not defined APP_DIR goto not_installed

echo Uninstall target: %APP_DIR%
echo.

rem ---------- 4) Run uninstall via absolute path to the installed uninstall core ----------
if exist "%APP_DIR%scripts\uninstall-win.cmd" (
  call "%APP_DIR%scripts\uninstall-win.cmd"
) else (
  rem Legacy install folder has no cmd entry; call uninstall-win.ps1 directly
  where powershell >nul 2>nul
  if errorlevel 1 (
    echo ERROR: PowerShell was not found.
    pause
    exit /b 1
  )
  powershell -NoProfile -ExecutionPolicy Bypass -File "%APP_DIR%scripts\uninstall-win.ps1"
)
goto :eof

:not_installed
echo.
echo WorkDaddy does not appear to be installed under
echo   %LOCALAPPDATA%\Programs\WorkDaddy
echo   %LOCALAPPDATA%\Programs\WorkDaddy AI
echo Nothing to uninstall.
pause
exit /b 1