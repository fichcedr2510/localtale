@echo off
rem LocalTale: stop the stack (only its own processes)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0stack\lt_stop.ps1"
