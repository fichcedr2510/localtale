# Features in and how to use them

## Fully local mode (default)
Start with **LocalTale Start (local)**. The start window shows each part coming up and the free VRAM after each step:
KoboldCpp (LLM + Whisper) → Chatterbox voice → ComfyUI + image proxy → SillyTavern. Stop everything with **LocalTale Stop** (it stops only the stack's own processes).
After the browser opens, press **Ctrl+F5** once.

## VoiceCast: a voice per character
- VoiceCast detects who speaks each quoted line (supports `" "`, `„ “` and `« »`) and rewrites only the `voice` field of the outgoing TTS request. Narration keeps its own narrator voice.
- Assign voices with the **Speaker**, **Voice**, **Delivery**, **Voices** and **Stats** buttons (Quick Reply set `Voice`, created automatically), or in `extensions/VoiceCast/config.json` (copy `config.example.json`; a `presets` block per card).
- Voice ids (`eve`, `carina`, `celeste`, `iris`, `aurora`, `ara`, `liora`, `luna`, `leo`, `rex`, `orion`, `atlas`) map to reference recordings in `local_stack/lt_voices.json`. Narrator = `eve`. Without a reference file, Chatterbox's built-in default voice is used.
- Unit test: `node sillytavern/extensions/VoiceCast/test_core.mjs`.

## Call Mode: talk like on the phone
- Phone button next to the send field, or `/call`. Hang up with the red button or `/call hangup`.
- **Half-duplex (default):** the mic closes while the AI talks. Bluetooth headsets leave hands-free mode and play the voice in music quality.
- **Interrupt:** tap the big hand button or press Space. The voice stops at once, queued audio is dropped and the mic re-opens.
- **Short replies:** switch in the call panel; 1-3 spoken sentences per reply during the call.
- Settings in the panel: silence before end of speech, mic sensitivity, mic choice, echo cancellation.
- Speech input uses the local Whisper in KoboldCpp. On iPhone/iPad it also works over Tailscale HTTPS (the mic needs a secure page).

## Voice output details
- Chatterbox multilingual speaks 23 languages (including English and German) and detects the language per reply.
- Markup is never read aloud: voice tags like `<whisper>` or `[breath]`, curly tags. `[pause]` becomes a real pause.
- Own voice: put a clean 8-15 s WAV of one speaker (who agreed) into `voices\own`, then write its file name into a slot in `stack/lt_voices.json`. No restart needed.
- Pause lengths: `pause_ms` in `lt_voices.json` (sentence 850 ms, comma 360 ms, ellipsis 1000 ms).

## Scene images
- SillyTavern → Extensions → **Image Generation**: source ComfyUI, URL `http://127.0.0.1:8190` (the swap proxy), workflow `lt_scene_fast.json` (set automatically).
- `lt_scene_quality.json`: SDXL base, 28 steps, slower and cleaner. Switch in the same panel.
- Use `/sd scene`, `/sd face` or the wand menu. LoRAs: put them into `ComfyUI\models\loras` and add a `LoraLoader` node to your own copy of a workflow.
- Workflows use the placeholders `%prompt%`, `%negative_prompt%`, `%width%`, `%height%`, `%seed%` that SillyTavern fills in.

## Memory and long chats
- **Memory Books:** summarises chat ranges into a lorebook. Use it every ~50-100 messages in long campaigns.
- **Objective:** keeps a goal with tasks and nudges the model towards it.
- **Guided Generations:** steer the next reply ("make her hesitate", "skip to the next morning") without writing it yourself.
- Do not let cards print a status block in every reply: it wastes context.

## Mobile
**UI Bar** groups the quick-reply buttons into big dark tabs (Utility, Chat, Scene, Actions, Voice) that work with a thumb. Reaching the PC from a phone: `MOBILE.md`.

## SceneView: scene image beside the chat
- Pack extension (installed to `data/default-user/extensions/SceneView`). Shows the newest image of the chat in a panel beside the chat (below it on narrow screens) and has a **Scene image** button plus an **auto** switch that requests an image after every AI reply.
- It does not render anything itself: it calls SillyTavern's own `/sd` command, so the Image Generation extension, ComfyUI, the workflows and the swap proxy do the work.
- `window.sceneViewAuto.set(true|false)` lets other extensions (Call Mode uses it) pause auto-images.
- Status: written for SillyTavern 1.19; tested only for syntax so far.

## Quick Reply set
`sillytavern/quick_replies/LocalTale.json`: Continue, Recap, Options, Short replies, Detailed, Plot twist, Scene change, New character, Explore, Talk, Rest, Retry differently, Scene image, Image: portrait. Enable it under *Extensions → Quick Reply → Global Quick Reply Sets*; UI Bar groups the buttons.
