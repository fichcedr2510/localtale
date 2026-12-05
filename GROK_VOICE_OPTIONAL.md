# Optional: Grok Voice (cloud) instead of the local voice

The default install is fully local. Some users prefer xAI's Grok Voice for very expressive speech. It is optional, costs money per use, and sends the reply text to xAI.

- You need your own xAI API account and key. Keep the key in an environment variable or a key file outside this pack. Never paste it into a card, a chat, a screenshot or a post.
- Run an OpenAI-compatible speech proxy on `http://127.0.0.1:7861` that forwards to the xAI speech API. LocalTale does not bundle this proxy; the default path is the local Chatterbox voice. Stop the local voice first (LocalTale Stop), then start KoboldCpp, ComfyUI and SillyTavern as usual and start that proxy instead of `lt_local_tts.py`.
- VoiceCast and Call Mode work unchanged; VoiceCast keeps only the official Grok Voice tags (`<whisper>`, `<soft>`, `[breath]`, `[laugh]` ...).
- Check xAI's terms for your use. Never clone a real person's voice.

To go back: LocalTale Stop, then LocalTale Start (local).
