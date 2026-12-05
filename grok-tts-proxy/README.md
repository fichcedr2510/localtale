# Grok TTS proxy

Optional OpenAI-compatible proxy that forwards SillyTavern TTS requests to the xAI speech API. The default LocalTale voice path is local Chatterbox; use this only if you want Grok Voice.

This folder is **AGPL-3.0**, not MIT. See [LICENSE](LICENSE) and [NOTICE](NOTICE).

## Run

Node 18 or newer. Put your key only in the environment. Never write it to a file in this repository.

```bash
export XAI_API_KEY=...    # never commit this
./start.sh
# Windows: start.bat
# listens on http://127.0.0.1:7861/v1/audio/speech
```

`curl http://127.0.0.1:7861/health` should report `grok tts proxy ok, key set`.

Optional environment variables: `GROK_TTS_PORT` (default 7861), `GROK_TTS_LANG` (default `en`), `EUR_PER_USD` (for the optional cost meter).

Full steps, including the SillyTavern TTS provider settings: [GROK_VOICE_OPTIONAL.md](../GROK_VOICE_OPTIONAL.md).
