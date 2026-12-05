# VRAM budget (fully local mode)

Measured on a reference PC (RTX 5080, 16 GB, Windows 11, November 2026) with the p16 profile. Image numbers are estimates for SDXL base 1.0 and have not been re-measured. Your numbers move with your desktop apps.

| What | VRAM | Measured how |
|---|---|---|
| Windows, browser, other apps | ~2.8 GB | `nvidia-smi` before the start (close Steam, video players and extra tabs to get this lower) |
| KoboldCpp: Gemma 4 12B Q4 + 64k context (q8 KV) + Whisper small | ~9.0 GB | free VRAM before/after KoboldCpp; the swap proxy measured 8.5 GB for the LLM alone |
| Chatterbox multilingual (voice) | ~3.2 GB | free VRAM before/after the voice bridge |
| ComfyUI idle (model loads at the first image) | ~0.4 GB | |
| **Everything loaded** | **~15.4 GB of 15.9 GB** | 0.5 GB left |
| SDXL base 1.0 (fp16) while rendering | ~7-8 GB | does not fit next to the LLM on 16 GB |

**What the swap proxy does on 16 GB:** for each image it unloads the LLM (~4 s), renders (about 5 s with the Lightning workflow, 20-30 s with the quality workflow on a current 16 GB card; estimates), hands the image to SillyTavern and reloads the LLM in the background (~6 s). Plan for roughly **20-45 s per image**, depending on the workflow. Chat and voice keep their VRAM; the LLM's prompt cache is rebuilt on the next reply.

**Smaller cards:**

| Profile | LLM | Context | Voice | Images |
|---|---|---|---|---|
| p24 (20 GB+) | Gemma 4 12B Q4 | 64k | GPU | yes, usually without unloading |
| p16 (15-19 GB) | Gemma 4 12B Q4 | 64k | GPU | yes, with LLM swap (tested) |
| p12 (11-14 GB) | Gemma 4 E4B Q4 (~5.3 GB) | 32k | GPU | yes, with LLM swap (untested) |
| p8 (7-10 GB) | Gemma 4 E4B Q4 | 16k | CPU (slow) | no |
| cpu | Gemma 4 E4B Q4 | 8k | CPU (slow) | no |

**Rules that keep 16 GB stable**

1. SillyTavern's context slider must equal the KoboldCpp context (the start script sets it). If ST asks for more than KoboldCpp loaded, KoboldCpp cuts the start of the prompt: the character definition and system prompt vanish in long chats.
2. One image at a time. Do not start a second ComfyUI or a game while the stack runs.
3. Less than 0.7 GB free after the start = close apps, or pick the next smaller profile (`LT_Install.bat -HwProfile p12`).
