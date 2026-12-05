# SillyTavern setup guide: local RP with a memory stack (16 GB VRAM)

Placeholders: `<ST_ROOT>` = your SillyTavern folder, `<KOBOLD_DIR>` = KoboldCpp folder, `<MODELS_DIR>` = where your GGUF files live.

## 1. Golden rule
One big VRAM user at a time. LLM + Chatterbox together only with 12B models; with 24B+ use a small TTS or none. ComfyUI always alone.

## 2. KoboldCpp (port 5001)
The installer writes a config per profile (`local_stack/kobold_<profile>.kcpps.template`). By hand: `--usecublas --gpulayers 99 --flashattention --quantkv 1 --port 5001 --skiplauncher`.

| Profile | Model | Context |
|---|---|---|
| p16 / p24 | Gemma 4 12B instruct, QAT Q4_0 (Apache-2.0) | 65536 |
| p12 | Gemma 4 E4B instruct, QAT Q4_0 (Apache-2.0) | 32768 |
| p8 / cpu | Gemma 4 E4B instruct, QAT Q4_0 (Apache-2.0) | 16384 / 8192 |

Any other GGUF model works too. Pick it from its author's Hugging Face page and read the model card's licence before you use it.

## 3. SillyTavern (port 8000)
1. `git clone https://github.com/SillyTavern/SillyTavern -b release`, run `Start.bat` once, close it.
2. Copy `presets/instruct`, `presets/context`, `presets/TextGen Settings` into `<ST_ROOT>/data/default-user/`.
3. API: *Text Completion → KoboldCpp → http://127.0.0.1:5001*. Save one connection profile per model.
4. No-think templates for reasoning models: **Gemma 4 (no think)** (included in `presets/`). Turn *sequences as stop strings* on.
5. Sampler: use the included `LT Gemma4 Local` presets (see `SAMPLER_PRESETS.md`).
6. World Info: scan depth 4, budget 3072. Edit `settings.json` only while ST is closed, then F5.

## 4. Memory stack
**Memory Books** (long-term memory → lorebook)
1. Wand menu next to the input → *Memory Books* → assign or create a chat lorebook.
2. *Auto-create memory summaries* on, interval 20–30 messages; or mark a scene with the arrow markers and create a memory manually.

**Summarize** (built in): source *Main API*, every ~10 messages, ~250 words, depth 2. This is the rolling summary in the prompt, separate from Memory Books.

**Objective**: *Extensions → Objective* → type a story goal (e.g. "Relight the lanterns of Lantern Vale before winter") → *Auto-Generate Tasks*. Task check frequency 4–6. No dice.

**Guided Generations**: steer the next reply or fix a swipe without editing the card; prompts are editable.

## 5. Voice
**Chatterbox (local, MIT)**: e.g. via [Chatterbox-TTS-Server](https://github.com/devnen/Chatterbox-TTS-Server) on port 8004 (~4 GB VRAM). Use a 10–20 s clean reference WAV of **your own voice or a voice you have a licence for**, never a cloned real person. The multilingual engine supports 23 languages.
ST: *TTS provider Chatterbox*, endpoint `http://localhost:8004`, temperature 0.78, exaggeration 0.55, CFG 0.18, split text on, chunk 80. Turn on *Auto generation*, *Skip codeblocks* and *Only narrate quotes*.

**Speech input**: Speech Recognition extension → provider *Browser* (`de-DE` / `en-US`) or *Whisper (local)*; message mode *append*; optional push-to-talk hotkey. Use Chrome/Edge.

## 6. VRM avatar
Install the VRM extension. Models → `<ST_ROOT>/data/default-user/assets/vrm/model/`, animations → `.../assets/vrm/animation/`. Map a model per character, default animation `neutral`, lip sync on.
Make your own avatar in VRoid Studio, or check every VRoid Hub model's conditions. Never redistribute VRMs or Mixamo FBX files.

## 7. Example card and Quick Replies
`example_card/Lantern_Vale_Adventure.json`: a family-friendly fantasy adventure with a narrator/game-master card, three original characters (Mira, Kael, Odo) and an embedded lorebook. Import it with *Character Management → Import*. No dice; status only on command.
`quick_replies/LocalTale.json` is copied by the installer. Enable it under *Extensions → Quick Reply → Global Quick Reply Sets*, or import it by hand.

## 8. Troubleshooting
| Problem | Fix |
|---|---|
| `<think>` / channel tags leak into replies | use the no-think templates, sequences as stop strings on |
| short or cut replies | raise response length; add a length rule to the card |
| rule text leaks into the story | keep Character's Note and Author's Note empty |
| CUDA out of memory | stop ComfyUI/TTS, raise `--moecpu`, smaller context or quant |
| repetition | DRY 0.8, rep pen 1.05, XTC on |
