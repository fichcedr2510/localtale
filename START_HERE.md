# START HERE

## Option A: one click (Windows 10/11, NVIDIA recommended)
1. Download or clone this repository to a short path, e.g. `D:\LT_pack` (not inside OneDrive).
2. Optional: double-click **`LT_Install_DryRun.bat`**. It shows every step and download and changes nothing.
3. Double-click **`LT_Install.bat`**. It shows every licence and asks before it installs tools.
4. When it says DONE: double-click **LocalTale Start (local)** on the desktop, wait for READY, press Ctrl+F5 in the browser.
5. In SillyTavern import `sillytavern/example_card/Lantern_Vale_Adventure.json` (Character Management → Import) and say hello. Phone call mode: the phone button or `/call`.

Details: `INSTALL_ONE_CLICK.md`. Hardware: `VRAM_BUDGET.md`. What everything does: `FEATURES.md`.

## Option B: let an AI agent do it (any OS)
Give an agent that can run commands on your PC this prompt (full rules in `AGENTS.md`):

```text
Please set up LocalTale on this machine. Follow AGENTS.md in this repository
(https://github.com/fichcedr2510/localtale or the local checkout I point you to).
1. Read README.md, INSTALL_ONE_CLICK.md and AGENTS.md completely.
2. On Windows: run  powershell -ExecutionPolicy Bypass -File installer\lt_install.ps1 -DryRun
   and show me the plan (profile, downloads, disk space). Ask me before the real run.
3. On Linux/macOS: follow AGENTS.md section "Linux / macOS" by hand with the pinned versions from installer/lt_components.json.
4. Never ask for my passwords, never write tokens into files, ask before deleting anything.
5. Finish with the report format from AGENTS.md.
```
