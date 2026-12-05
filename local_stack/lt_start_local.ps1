<#  lt_start_local.ps1 - LocalTale pack (MIT). Starts the FULLY LOCAL stack, no cloud:
    LLM = KoboldCpp (Gemma 4) + built-in Whisper STT (port 5001)
    TTS = Chatterbox multilingual bridge (port 7861, OpenAI-compatible)
    IMG = ComfyUI (8188) behind the VRAM smart-swap proxy (8190): KoboldCpp is unloaded for an image only when VRAM is short
    UI  = SillyTavern (8000), opens the browser.
    Reads <root>\lt_config.json written by the installer. Stops only processes started from <root>. Log: <root>\logs\start_<time>.log #>
param([switch]$NoPause)
$ErrorActionPreference = 'Continue'
$Root = Split-Path -Parent $PSScriptRoot
$cfg = Get-Content -Raw -Encoding UTF8 (Join-Path $Root 'lt_config.json') | ConvertFrom-Json
$m = New-Object Threading.Mutex($false, 'Local\LocalTaleStart'); $got = $false
try { $got = $m.WaitOne(0) } catch [Threading.AbandonedMutexException] { $got = $true }
if (-not $got) { Write-Host 'Another LocalTale Start is running. Wait until it says READY.' -ForegroundColor Yellow; if (-not $NoPause) { Read-Host 'Enter to close' }; exit 2 }
$LD = Join-Path $Root 'logs'; New-Item -ItemType Directory -Force $LD | Out-Null
$LOG = Join-Path $LD ('start_{0}.log' -f (Get-Date -Format 'yyyyMMdd_HHmmss'))
function L($t, $c = 'Gray') { $l = '{0} {1}' -f (Get-Date -Format HH:mm:ss), $t; Add-Content -Path $LOG -Value $l -Encoding UTF8; Write-Host $l -ForegroundColor $c }
function Fail($t) { L "ERROR: $t" Red; L "Log: $LOG" Yellow; if (-not $NoPause) { Read-Host 'Window stays open. Enter to close' }; exit 1 }
function Up($p) { try { $c = New-Object Net.Sockets.TcpClient; $c.Connect('127.0.0.1', $p); $c.Close(); $true } catch { $false } }
function WaitFor($name, $sb, $sec) { for ($i = 0; $i -lt $sec; $i += 2) { if (& $sb) { L "$name ready after $i s" Green; return $true }; Start-Sleep 2 }; return $false }
function FreeGB { try { [double]((& nvidia-smi --query-gpu=memory.free --format=csv,noheader,nounits) -split "`n")[0] / 1024 } catch { -1 } }
function UsedGB { try { [double]((& nvidia-smi --query-gpu=memory.used --format=csv,noheader,nounits) -split "`n")[0] / 1024 } catch { -1 } }

L ("LocalTale FULLY LOCAL | profile {0} | context {1} | images {2} | voice {3}" -f $cfg.profile, $cfg.ctx, $cfg.images, $cfg.voice) Cyan
& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'lt_stop.ps1') -Quiet
Start-Sleep 2
$ports = @(5001, 8000); if ($cfg.voice) { $ports += 7861 }; if ($cfg.images) { $ports += 8188, 8190 }
foreach ($p in $ports) { if (Up $p) { Fail "Port $p is used by another program. Close it (or reboot) and start again." } }

# SillyTavern settings: local providers, context = Kobold context, preset, regex (needs ST stopped; idempotent)
$set = Join-Path $cfg.st_user 'settings.json'
if (Test-Path $set) {
  Copy-Item -Force $set ($set + '.lt-bak')
  $preset = Join-Path $cfg.st_user ('TextGen Settings\{0}.json' -f $cfg.st_preset)
  & node (Join-Path $PSScriptRoot 'lt_set_st_local.js') $set $cfg.ctx $preset 2>&1 | ForEach-Object { L "$_" }
  if ($LASTEXITCODE -ne 0) { Copy-Item -Force ($set + '.lt-bak') $set; L 'Could not apply SillyTavern settings (backup restored) - set them by hand, see README.' Yellow }
} else { L 'SillyTavern settings.json not created yet - run LocalTale Start once more after the first start.' Yellow }

$env:HF_HUB_OFFLINE = '1'; $env:TRANSFORMERS_OFFLINE = '1'
$ff = (Get-Command ffmpeg -ErrorAction SilentlyContinue); if ($ff) { $env:LOCAL_TTS_FFMPEG = $ff.Source } else { L 'Note: ffmpeg missing - voice is sent as WAV instead of an MP3 stream (slower start).' Yellow }
$base = UsedGB; L ("VRAM already used by Windows/apps: {0:N1} GB" -f $base) Cyan
if ($base -gt 2.5) { L 'Tip: close Steam, video players and extra browser tabs - every GB helps on 16 GB.' Yellow }

L 'Step 1/4: KoboldCpp (LLM + Whisper)'
Start-Process cmd.exe -WorkingDirectory (Split-Path -Parent $cfg.kobold_exe) -ArgumentList '/c', ("title LocalTale KoboldCpp (keep open) & `"{0}`" --config `"{1}`" || pause" -f $cfg.kobold_exe, $cfg.kobold_cfg)
if (-not (WaitFor 'KoboldCpp' { try { (Invoke-RestMethod http://127.0.0.1:5001/api/v1/model -TimeoutSec 3).result -notmatch 'inactive' } catch { $false } } 300)) { Fail 'KoboldCpp not ready after 5 minutes (read its window).' }
L ("free VRAM: {0:N1} GB" -f (FreeGB)) Cyan

if ($cfg.voice) {
  L 'Step 2/4: Chatterbox voice (port 7861)'
  $env:LT_ROOT = $Root; $env:LT_VOICES_DIR = $cfg.voices_dir; $env:CB_MODEL_DIR = $cfg.cb_model_dir
  $env:LOCAL_STT_FLAG = Join-Path $cfg.st_user 'user\files\grok_stt.json'; $env:LOCAL_STT_PORT = '5001'; $env:LOCAL_STT_LANG = $(if ($cfg.PSObject.Properties['stt_lang']) { $cfg.stt_lang } else { 'en' })
  if ($cfg.tts_device -eq 'cpu') { $env:CUDA_VISIBLE_DEVICES = '-1' }
  Start-Process cmd.exe -WorkingDirectory $PSScriptRoot -ArgumentList '/c', ("title LocalTale Voice (keep open) & `"{0}`" `"{1}`" || pause" -f $cfg.cb_python, (Join-Path $PSScriptRoot 'lt_local_tts.py'))
  if (-not (WaitFor 'Chatterbox' { try { (Invoke-WebRequest http://127.0.0.1:7861/health -UseBasicParsing -TimeoutSec 3).StatusCode -eq 200 } catch { $false } } 300)) { L 'Warning: voice not ready - chat works, only without voice.' Yellow }
  Remove-Item Env:\CUDA_VISIBLE_DEVICES -ErrorAction SilentlyContinue
  L ("free VRAM: {0:N1} GB" -f (FreeGB)) Cyan
}

if ($cfg.images) {
  L 'Step 3/4: ComfyUI (images) + swap proxy'
  $py = Join-Path $cfg.comfy_dir 'python_embeded\python.exe'
  Start-Process cmd.exe -WorkingDirectory $cfg.comfy_dir -ArgumentList '/c', ("title LocalTale ComfyUI (keep open) & `"{0}`" -s ComfyUI\main.py --windows-standalone-build --disable-auto-launch --disable-metadata --listen 127.0.0.1 --port 8188 --fp8_e4m3fn-unet --reserve-vram 1 || pause" -f $py)
  if (-not (WaitFor 'ComfyUI' { Up 8188 } 300)) { Fail 'ComfyUI not ready after 5 minutes (read its window).' }
  $env:SWAP_STATUS_FILE = Join-Path $cfg.st_user 'user\files\swap_status.json'; $env:SWAP_MODE = 'smart'; $env:SWAP_THRESHOLD_GB = [string]$cfg.swap_threshold_gb
  $env:KOBOLD_RELOAD_TARGET = 'initial_model'; $env:KEEP_IMAGE_MODEL = '0'; $env:KCPP_ADMINPASSWORD = ''
  Start-Process cmd.exe -WorkingDirectory $PSScriptRoot -ArgumentList '/c', ("title LocalTale Image proxy 8190 (keep open) & `"{0}`" `"{1}`" || pause" -f $py, (Join-Path $PSScriptRoot 'lt_image_swap_proxy.py'))
  if (-not (WaitFor 'image proxy' { Up 8190 } 30)) { Fail 'Image proxy (8190) did not start.' }
}

L 'Step 4/4: SillyTavern (port 8000, opens the browser)'
Start-Process cmd.exe -WorkingDirectory $cfg.st_dir -ArgumentList '/c', ("title LocalTale SillyTavern (keep open) & node `"{0}`" --browserLaunchEnabled=true || pause" -f (Join-Path $cfg.st_dir 'server.js'))
if (-not (WaitFor 'SillyTavern' { Up 8000 } 180)) { Fail 'SillyTavern (8000) did not start.' }
L 'READY - fully local. In SillyTavern press Ctrl+F5.' Green
L ("Preset: {0} | Instruct + Context template: Gemma 4 (no think) | ST context = {1}" -f $cfg.st_preset, $cfg.ctx)
if ($cfg.images) { L 'Images: if VRAM is short, the LLM pauses for each image (about 50 s on 16 GB).' }
L "Log: $LOG"
Start-Sleep 10
