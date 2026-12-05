# Optional: Grok Voice (cloud) instead of the local voice

The default install is fully local. Some users prefer xAI's Grok Voice for very expressive speech. It is optional, costs money per use, and sends the reply text to xAI.

- You need your own xAI API account and key. Put the key only in the environment variable `XAI_API_KEY`. Never put it in a file in this repository, and never paste it into a card, a chat, a screenshot or a post.
- Stop the local voice first (LocalTale Stop). Then start KoboldCpp, ComfyUI and SillyTavern as usual, and start the bundled proxy instead of `lt_local_tts.py`:

  ```bash
  export XAI_API_KEY=...    # never commit this
  cd grok-tts-proxy && ./start.sh
  # Windows: start.bat
  # listens on http://127.0.0.1:7861/v1/audio/speech
  ```

  Check with `curl http://127.0.0.1:7861/health` — you should see `grok tts proxy ok, key set`.
- In SillyTavern: **Extensions → TTS → Provider: OpenAI Compatible**. Set the endpoint to `http://127.0.0.1:7861/v1/audio/speech`, any model name, and a default voice. Save, then reload the page.
- VoiceCast and Call Mode work unchanged; VoiceCast keeps only the official Grok Voice tags (`<whisper>`, `<soft>`, `[breath]`, `[laugh]` ...).
- Optional environment variables: `GROK_TTS_PORT` (default 7861), `GROK_TTS_LANG` (default `en`), `EUR_PER_USD` (for the optional cost meter).
- This proxy is **AGPL-3.0** (see `grok-tts-proxy/LICENSE`). Check xAI's terms for your use. Never clone a real person's voice.

To go back: LocalTale Stop, then LocalTale Start (local).
