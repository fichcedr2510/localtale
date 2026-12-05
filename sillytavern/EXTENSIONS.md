# SillyTavern extensions used in this stack

Install: *Extensions (stacked-cubes icon) → Install extension* → paste the repo URL → reload (F5). Nothing here is bundled; always install from the original repo.

| Extension | Repo | Licence | What it does in this stack | Cost |
|---|---|---|---|---|
| **Memory Books** | <https://github.com/aikohanasaki/SillyTavern-MemoryBooks> | AGPL-3.0 | turns chat scenes into summarised lorebook entries (auto every ~20–30 messages, or mark a scene manually). Main long-term memory. | one extra LLM call per memory |
| **Objective** | <https://github.com/SillyTavern/Extension-Objective> | AGPL-3.0 | enter a story goal, auto-generate tasks, the AI works through them. No dice. Task check every 4–6 messages. | small extra calls |
| **Speech Recognition** | <https://github.com/SillyTavern/Extension-Speech-Recognition> | GPL-3.0 | microphone → text (Browser provider or local Whisper), message mode *append* | none / Whisper on CPU/GPU |
| **Guided Generations** | <https://github.com/Samueras/GuidedGenerations-Extension> | GPL-3.0 | steer the next reply, correct swipes, keep instructions for several messages | on demand |
| **VRM** | <https://github.com/SillyTavern/Extension-VRM> | GPL-3.0 | 3D avatar with expressions, animations and lip sync | GPU (light) |
| Summarize (built in) | part of SillyTavern | AGPL-3.0 | rolling story summary in the prompt (separate from Memory Books) | one call every ~10 messages |
| Silent Tracker *(optional)* | not published | own extension | `/stats`, `/inv`, `/party` read-outs on command; changes tracked silently in chat metadata | none |

**Not used on purpose:** dice/RNG extensions (the GM card decides outcomes narratively), duplicate trackers, Live2D (VRM is enough).
