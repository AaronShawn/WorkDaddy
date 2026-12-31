@echo off
rem ============================================================
rem  WorkDaddy portable entry point (double-click after extracting the ZIP).
rem  Uses the same native launcher and privilege boundary as the Setup.exe edition.
rem ============================================================
setlocal
chcp 65001 >nul 2>&1
echo WorkDaddy launcher starting...
if not exist "%~dp0WorkDaddyLauncher.exe" (
  echo ERROR: %~dp0WorkDaddyLauncher.exe was not found.
  pause
  exit /b 1
)
"%~dp0WorkDaddyLauncher.exe"
exit /b %ERRORLEVEL%
