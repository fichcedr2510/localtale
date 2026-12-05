@echo off
rem LocalTale one-click installer (Windows 10/11). Safe to run again: it resumes and skips finished steps.
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-ChildItem -Recurse -LiteralPath '%~dp0' | Unblock-File" 2>nul
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0installer\lt_install.ps1" %*
echo.
pause
