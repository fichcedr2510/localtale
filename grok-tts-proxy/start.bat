@echo off
if "%XAI_API_KEY%"=="" (
  echo Set XAI_API_KEY in the environment before starting the proxy.
  echo Do not put the key in a file in this folder.
  exit /b 1
)
cd /d "%~dp0"
node grok_tts_proxy.js %*
