# AGENTS.md: LocalTale

Machine-oriented setup instructions. Humans: see README.md (Quick Start A).

## Goal
Install the local storyteller stack (SillyTavern + KoboldCpp + local STT/TTS + ComfyUI scene images + pack extensions) for the user, verify it, and report. Nothing leaves the PC.

## Rules
1. Official sources only: the GitHub repos and Hugging Face pages listed in `installer/lt_components.json`. No mirrors, re-uploads or torrents.
2. Verify every download against the sha256 in `lt_components.json`. On mismatch: delete the file, retry once, then stop and report.
3. Show the licence table (`LICENSES.md`) and get the user's yes before downloading models.
4. Never ask for passwords. Never write tokens or API keys into files, logs, chats or commits. xAI/Grok keys (optional cloud voice) belong in an environment variable.
5. Do not delete, overwrite or move user files without asking. Back up first (the installer does).
6. Do not start a second ComfyUI or KoboldCpp if one is already running; ask.
7. Do not add model weights, voices or avatars to the repository.
8. Keep the default content family-friendly. Do not swap in models whose licence forbids the use or redistribution.

## Windows 10/11 (preferred path)
```powershell
powershell -ExecutionPolicy Bypass -File installer\lt_install.ps1 -DryRun    # plan only, changes nothing
powershell -ExecutionPolicy Bypass -File installer\lt_install.ps1            # real run, asks for licences
```
Show the dry-run output (profile, downloads, disk space) and ask before the real run. Useful flags: `-InstallDir`, `-HwProfile p24|p16|p12|p8|cpu`, `-Mode text`, `-SttLang en|de`, `-Skip comfyui`, `-Yes -AcceptLicenses` (only after the user read the licences). The script is resumable: after an error fix the cause and run it again.

## Linux / macOS (manual, same pinned versions)
The installer is Windows-only. Reproduce its steps with the values from `installer/lt_components.json`:
1. Tools: git, Node.js 20+, ffmpeg (optional), Python 3.11 (via `uv`).
2. SillyTavern: `git clone --branch <apps.sillytavern.ref> https://github.com/SillyTavern/SillyTavern`, `npm install --omit=dev`.
3. KoboldCpp: build or download the release for your platform (`https://github.com/LostRuins/koboldcpp`). Use `local_stack/kobold_<profile>.kcpps.template` as a starting point; replace `model`, `whispermodel` and paths. Port 5001.
4. Models: download the files under `models` for the chosen profile into a models folder, check sha256.
5. Chatterbox: create a Python 3.11 venv, install `chatterbox-tts` as pinned, download the files listed under `apps.chatterbox.files`. Run `local_stack/lt_local_tts.py` (port 7861). It is a plain OpenAI-compatible speech API.
6. ComfyUI: install the official release for your platform, put `sd_xl_base_1.0.safetensors` into `models/checkpoints` and the Lightning LoRA into `models/loras`. Run it on port 8188. Optional: `local_stack/lt_image_swap_proxy.py` (port 8190) between SillyTavern and ComfyUI if the LLM and image model do not fit together.
7. SillyTavern data (`<ST>/data/<user>/`): copy `sillytavern/extensions/*` to `extensions/`, `sillytavern/presets/*` to the matching `TextGen Settings`, `instruct`, `context` folders, `sillytavern/quick_replies/*.json` to `QuickReplies/`, `comfyui/workflows_st/*.json` to `user/workflows/`. Install the four third-party extensions from `apps.st_extensions` at their pinned commits.
8. Copy `settings.json` somewhere safe, then, with SillyTavern stopped, run `node local_stack/lt_set_st_local.js <settings.json> <contextSize> "<preset file>"`. It points ST at KoboldCpp, Chatterbox, Whisper and the image proxy.

## Verify
1. `GET http://127.0.0.1:5001/api/v1/model` returns the loaded model.
2. `GET http://127.0.0.1:7861/health` returns 200 (voice).
3. `GET http://127.0.0.1:8188/system_stats` returns JSON (ComfyUI, if installed).
4. `GET http://127.0.0.1:8000/` returns 200 (SillyTavern).
5. `node sillytavern/extensions/VoiceCast/test_core.mjs` prints `all tests passed`.
6. Ask the user to press Ctrl+F5 in SillyTavern, import `sillytavern/example_card/Lantern_Vale_Adventure.json` and send one message.

## Optional cloud voice
Only if the user asks: see `GROK_VOICE_OPTIONAL.md`. It costs money and sends reply text to xAI. The default voice is local. The proxy lives in `grok-tts-proxy/` (AGPL-3.0). Start it with `XAI_API_KEY` set in the environment (`cd grok-tts-proxy && ./start.sh` or `start.bat`). Never write the key into a file, and do not start the proxy unless the user asks and has a key.

## Final report
```
Profile: <p16 ...> | GPU: <name, VRAM> | Disk used: <GB>
Installed: SillyTavern <ver>, KoboldCpp <ver>, <LLM file>, Whisper <file>, Chatterbox <ver>, ComfyUI <ver>, <image checkpoint>
Checks: <list from "Verify", ok / failed>
Left for the user: Ctrl+F5, import example adventure, enable Quick Reply set LocalTale
Problems: <none | details>
```
