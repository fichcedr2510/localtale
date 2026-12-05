# Sampler presets (Gemma 4, SillyTavern Text Completion / KoboldCpp)

The installer adds `LT Gemma4 Local 64k / 32k / 16k / 8k` and the start script selects the one that matches your profile.

| Setting | Value | Why |
|---|---|---|
| Temperature | **1.0** | Google's recommended temperature for Gemma. Above ~1.3 replies turn into word salad. |
| Min P | **0.05** | cuts the junk tail without making replies bland |
| Top P / Top K | 1 / 0 (off) | Min P does this job |
| DRY multiplier / base / allowed length | **0.8** / 1.75 / 2 | fights repeated phrases better than a high repetition penalty |
| XTC threshold / probability | 0.1 / **0.5** | more varied word choice |
| Repetition penalty | **1.03** (range 4096) | keep it at or below 1.05 |
| Mirostat, dynamic temperature, smoothing | **off** | they fight Min P and XTC |
| Context | = KoboldCpp context | 64k on 16 GB. Never higher than what KoboldCpp loaded. |
| Instruct + context template | `Gemma 4 (no think)` | skips the thinking channel, faster replies |

**Tuning**

- Replies too tame or too similar: temperature 1.1 or XTC probability 0.6, one small step at a time.
- Replies chaotic: temperature 0.9 or Min P 0.08.
- Repetition: DRY multiplier 1.0 (not a higher repetition penalty).
- Worn-out phrases: add them to *Banned Tokens/Strings → preset-specific list*, one per line in quotes.
- After a change, click the disk icon next to the preset, or it is lost on reload.
