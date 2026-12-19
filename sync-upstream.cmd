@echo off
chcp 65001 >nul
setlocal
set "PS1=%~dp0sync-upstream.ps1"
where pwsh >nul 2>nul
if not errorlevel 1 (
  pwsh -NoProfile -ExecutionPolicy Bypass -File "%PS1%"
) else (
  powershell -NoProfile -ExecutionPolicy Bypass -File "%PS1%"
)
echo.
pause
