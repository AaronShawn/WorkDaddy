@echo off
rem WorkDaddy Windows release packaging entry point
rem Interactive double-click prompts for a version; pass -Version x.y.z on the command line.
setlocal
chcp 65001 >nul 2>&1

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0build-win-release.ps1" %*
set "EXIT_CODE=%ERRORLEVEL%"
echo.
if "%EXIT_CODE%"=="0" (
  echo 双版本安装包已生成。
) else (
  echo 打包失败，退出码 %EXIT_CODE%。
)
pause
exit /b %EXIT_CODE%
