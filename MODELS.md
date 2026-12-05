# Models and tools: where the installer gets them

The installer downloads every file from these original pages and checks its sha256 (full values and revisions in `installer/lt_components.json`). Nothing is rehosted here. Licence table: `LICENSES.md`.

| File | Used for | Source | Profiles |
|---|---|---|---|
| `gemma-4-12b-it-qat-q4_0.gguf` | chat LLM | [google/gemma-4-12B-it-qat-q4_0-gguf](https://huggingface.co/google/gemma-4-12B-it-qat-q4_0-gguf) | p24, p16 |
| `gemma-4-E4B_q4_0-it.gguf` | smaller chat LLM | [google/gemma-4-E4B-it-qat-q4_0-gguf](https://huggingface.co/google/gemma-4-E4B-it-qat-q4_0-gguf) | p12, p8, cpu |
| `ggml-small-q5_1.bin` | speech to text | [ggerganov/whisper.cpp](https://huggingface.co/ggerganov/whisper.cpp) | p24, p16, p12 |
| `ggml-base-q5_1.bin` | speech to text (small) | same | p8, cpu |
| Chatterbox multilingual files | local text to speech | [ResembleAI/chatterbox](https://huggingface.co/ResembleAI/chatterbox) | all with voice |
| `sd_xl_base_1.0.safetensors` | scene images | [stabilityai/stable-diffusion-xl-base-1.0](https://huggingface.co/stabilityai/stable-diffusion-xl-base-1.0) | p24, p16, p12 |
| `sdxl_lightning_4step_lora.safetensors` | fast 4-step images | [ByteDance/SDXL-Lightning](https://huggingface.co/ByteDance/SDXL-Lightning) | p24, p16, p12 |

Status: none of these downloads were re-tested end to end after the repository was assembled (`tested: false` in `lt_components.json`). Report problems as issues.

## Apps

| App | Version | Source |
|---|---|---|
| SillyTavern | 1.19.0 | https://github.com/SillyTavern/SillyTavern |
| KoboldCpp | 1.122.1 | https://github.com/LostRuins/koboldcpp |
| ComfyUI portable | 0.46.0 | https://github.com/Comfy-Org/ComfyUI |
| uv | 0.13.9 | https://github.com/astral-sh/uv |
| chatterbox-tts | 0.1.6 | https://github.com/resemble-ai/chatterbox |

## SillyTavern extensions (pinned commits)

| Name | Repository | Commit |
|---|---|---|
| SillyTavern-MemoryBooks | https://github.com/aikohanasaki/SillyTavern-MemoryBooks | `5a79f6672a` |
| Extension-Objective | https://github.com/SillyTavern/Extension-Objective | `c04a263e20` |
| GuidedGenerations-Extension | https://github.com/Samueras/GuidedGenerations-Extension | `64456d429b` |
| Extension-Speech-Recognition | https://github.com/SillyTavern/Extension-Speech-Recognition | `23658112ac` |

Pack extensions (VoiceCast, Call Mode, SceneView, UI Bar, STT Router) live in `sillytavern/extensions/` (MIT).

## Using other models
Any GGUF chat model and any SDXL checkpoint works. Read the licence on the model page first and do not ship checkpoints or finetunes in a public repo unless their licence allows redistribution.
