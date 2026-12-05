# LocalTale

A fully local **AI storyteller and roleplay stack** for one consumer GPU: chat, voice in, voice out and scene images, all on your own PC. No cloud, no account and no API key are required.

> Built with **Grok Bot** as an agentic dev partner on a local **RTX 5080 (16 GB)** stack. Not affiliated with SillyTavern, KoboldCpp, ComfyUI, Resemble AI, Google or xAI.

| Part | Tool | What it does |
|---|---|---|
| Chat / story | [SillyTavern](https://github.com/SillyTavern/SillyTavern) + [KoboldCpp](https://github.com/LostRuins/koboldcpp) | Gemma 4 (12B on 16 GB, E4B on smaller cards), 64k context on 16 GB |
| Voice input | KoboldCpp built-in Whisper | speech to text without browser or cloud STT |
| Voice output | [Chatterbox](https://github.com/resemble-ai/chatterbox) multilingual (local) | streamed sentence by sentence, stops at once when you interrupt. Optional: xAI Grok Voice through a proxy |
| Per-speaker voices | **VoiceCast** (in this repo) | every character in a scene gets their own voice; Quick Reply buttons Speaker, Voice, Delivery, Voices, Stats |
| Phone-call mode | **Call Mode** | talk hands-free; half-duplex so Bluetooth headsets keep music quality |
| Scene images | [ComfyUI](https://github.com/Comfy-Org/ComfyUI) + SDXL base 1.0 (+ Lightning LoRA) | fast (4 steps) and quality (28 steps) workflows |
| Scene panel | **SceneView** | newest scene image beside the chat, "Scene image" button, optional auto-image |
| VRAM manager | **image swap proxy** | unloads the LLM only when an image would not fit, reloads it right after |
| Buttons | Quick Reply set `LocalTale` + **UI Bar** | Continue, Recap, Options, Plot twist, Scene change, Scene image ... in big grouped buttons |
| Long chats | Memory Books, Objective, Guided Generations | summaries, goals, steering |
| Mobile | UI Bar + Tailscale | use it from phone or tablet (`MOBILE.md`) |

Full feature list: `FEATURES.md`.

## Hardware

| GPU VRAM | Profile | What you get |
|---|---|---|
| 20 GB+ | p24 | everything, images mostly without unloading the LLM |
| **16 GB** | **p16 (recommended, tested)** | **full experience**; the LLM pauses for each image (about 20-45 s per image) |
| 12 GB | p12 | smaller LLM (Gemma 4 E4B), 32k context, images with LLM swap (untested) |
| 8 GB | p8 | text + voice (voice on CPU, slower), no images |
| no NVIDIA | cpu | text + slow voice only (untested) |

Also needed: Windows 10/11 for the one-click installer (other systems: use an AI agent, see `AGENTS.md`), 40 GB free disk, 32 GB RAM recommended. Exact numbers: `VRAM_BUDGET.md`.

## Scope of this public edition

This is the **SFW public edition**. Some feature options are not included here, for example the advanced scene and character panel and extra image or video workflows. There is no mature-content (NSFW) mode in this repository. You can swap in other LLM, image or TTS models.

Anyone who extends this stack is responsible for the licences of the models they use, for the laws where they live, and for keeping any mature content adults-only and private or age-verified.

## Quick Start

### A. Manual / one click (for humans)
1. Clone or download this repository to a short path such as `D:\LT_pack`.
2. Optional: run `LT_Install_DryRun.bat` to see every step and download without changing anything.
3. Run `LT_Install.bat`. It detects your GPU, picks a profile, shows every licence, downloads only from the original publishers with sha256 checks, installs SillyTavern, KoboldCpp, ComfyUI (portable), Chatterbox and the extensions, and puts **LocalTale Start (local)** and **LocalTale Stop** on your desktop. Re-run it any time: it resumes and skips finished steps.
4. Start **LocalTale Start (local)**, wait for READY, press Ctrl+F5 in SillyTavern.
5. Import `sillytavern/example_card/Lantern_Vale_Adventure.json` (*Character Management → Import*) and enable the Quick Reply set `LocalTale` (*Extensions → Quick Reply*).

More: `START_HERE.md`, `INSTALL_ONE_CLICK.md`, `sillytavern/SETUP_GUIDE.md`.

### B. Let an AI agent do it
Paste this into an agent that can run commands on your machine (Grok Bot, Grok Build, Hermes, a Claude-Code-style CLI, Cursor or similar):

```text
Set up LocalTale on this machine. Follow AGENTS.md in https://github.com/fichcedr2510/localtale
(or the local checkout I point you to). Start with the dry run, show me the plan (profile, downloads, disk space)
and ask before the real run. Never ask for my passwords, never write tokens into files, ask before deleting anything.
Finish with the report format from AGENTS.md.
```

## Repository layout

```
installer/        lt_install.ps1 + lt_components.json (pinned versions, sha256, licences)
local_stack/      start/stop scripts, local TTS bridge, image swap proxy, KoboldCpp profile templates, voice map
sillytavern/      extensions (VoiceCast, CallMode, SceneView, UIBar, SttRouter), presets, Quick Reply set, example adventure
comfyui/          scene workflows for SillyTavern (fast + quality)
grok-tts-proxy/   optional xAI Grok Voice proxy (AGPL-3.0; see GROK_VOICE_OPTIONAL.md)
*.md              README, START_HERE, AGENTS, FEATURES, MODELS, LICENSES, VRAM_BUDGET, MOBILE, SAMPLER_PRESETS ...
```

## Related projects
- VoiceCast (per-speaker voices) ships in this repository under `sillytavern/extensions/VoiceCast`. Optional cloud voice: the AGPL-3.0 proxy in `grok-tts-proxy/` (`GROK_VOICE_OPTIONAL.md`).
- [comfyui-agent-bridge](https://github.com/fichcedr2510/comfyui-agent-bridge): an MCP server that lets a local LLM agent drive ComfyUI on a single GPU by taking turns with the LLM for VRAM. Use it when an agent, not SillyTavern, should generate images.
- [ace-step-ui-extras](https://github.com/fichcedr2510/ace-step-ui-extras): a tested patch series and preset pack for the ACE-Step UI.

## Notes
- Everything installs with normal, publisher-supported models and licences (`LICENSES.md`). No model weights, voices or avatars are redistributed here.
- Replies and images are AI-generated. Do not use real people's likeness or voices without their consent.
- Local only: the services listen on `127.0.0.1`. Phones use the PC through Tailscale (`MOBILE.md`); never expose the ports to the internet.
- Status: assembled from a working local setup. The one-click installer's dry run and the unit tests were run; a full fresh install of this exact repository has not been re-tested yet. Please open issues.

## License
MIT, see [LICENSE](LICENSE). Third-party components keep their own licences: [LICENSES.md](LICENSES.md).
