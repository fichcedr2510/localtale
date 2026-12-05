@echo off
rem Shows every step the installer would take. Changes nothing.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0installer\lt_install.ps1" -DryRun %*
echo.
pause
