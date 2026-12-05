# One-click installer (Windows 10/11 x64)

## Quick start
1. Unzip the pack to a short path, e.g. `D:\LT_pack` (not inside OneDrive).
2. Optional: `LT_Install_DryRun.bat` shows every step and download without changing anything.
3. Double-click **`LT_Install.bat`**. Answer the questions (licences, optional tools).
4. When it says **DONE**, double-click **LocalTale Start (local)** on the desktop.

Plan for 1-2 hours on a fast connection: about 25-30 GB of downloads on the 16 GB profile.

## What it does, step by step
| Step | What happens | Safe to repeat? |
|---|---|---|
| Preflight | reads GPU, VRAM and driver with `nvidia-smi`, picks a profile, checks disk space | yes |
| Licences | lists the licence of every component that will be downloaded; you type `YES` | yes |
| Tools | git, Node.js 20+, 7-Zip, ffmpeg (optional); missing ones via `winget`, only after asking | yes |
| SillyTavern | pinned release from GitHub, `npm install`; existing install: updated only if you have no local code changes | yes |
| SillyTavern data | pack extensions (VoiceCast, Call Mode, SceneView, UI Bar, STT Router), presets, Quick Reply set, image workflows; third-party extensions pinned to tested commits. Existing folders are backed up first | yes |
| KoboldCpp | pinned `koboldcpp.exe`, sha256-checked; config for your profile | yes |
| Models | LLM, Whisper, SDXL base checkpoint, SDXL-Lightning LoRA, Chatterbox weights; each sha256-checked, resumable | yes |
| Chatterbox | Python 3.11 env via `uv`, PyTorch CUDA 12.8, `chatterbox-tts` 0.1.6 | yes |
| ComfyUI | official portable build (pinned, no custom nodes needed) | yes |
| Stack | start/stop scripts, voice bridge, image proxy, `lt_config.json`, desktop shortcuts | yes |
| Verify | files present, LLM checksum, Chatterbox import + CUDA, ports | yes |

**Resume:** every finished step is stored in `<InstallDir>\lt_state.json`. Downloads continue where they stopped. After an error, fix the cause and run `LT_Install.bat` again.
**Logs:** `<InstallDir>\logs\install_<time>.log`. **Backups:** `<InstallDir>\backups\<time>\` before anything is overwritten.
**Nothing secret is stored.** The installer never asks for passwords and never writes tokens to disk or logs.

## Options
Run from a terminal in the pack folder: `powershell -ExecutionPolicy Bypass -File installer\lt_install.ps1 <options>`

| Option | Meaning |
|---|---|
| `-InstallDir D:\LocalTale` | target folder (default `D:\LocalTale`, else `C:\LocalTale`) |
| `-HwProfile p16` | force a profile: `p24`, `p16`, `p12`, `p8`, `cpu` (default: auto) |
| `-Mode text` | chat + speech input only, no voice output, no images |
| `-SttLang de` | speech input language (`en` default) |
| `-DryRun` | show everything, change nothing |
| `-Force` | redo finished steps (downloads are still skipped when the checksum matches) |
| `-Skip comfyui` | skip named steps |
| `-Yes -AcceptLicenses` | unattended (only after you read the licences once) |

## Troubleshooting
- **`sha256 mismatch`:** the file was corrupted or the publisher replaced it. The file is deleted; run again. If it repeats, check the model page and `MODELS.md`.
- **Download fails repeatedly:** download the file by hand from the model page listed in `MODELS.md`, put it into the matching folder, then run again (it checks the hash and continues).
- **RTX 50 series:** NVIDIA driver 570 or newer.
- **Port in use** at start: another program uses 5001, 7861, 8000, 8188 or 8190. Close it or reboot.
- **Out of memory / very slow:** close apps (see `VRAM_BUDGET.md`) or reinstall with the next smaller profile.
- **SillyTavern shows old settings:** press Ctrl+F5.

## Uninstall
LocalTale Stop, then delete the install folder and the two desktop shortcuts. Tools installed by winget stay (remove them in Windows settings if you want).
