# Phone and tablet (iOS / Android) via Tailscale

The stack runs on your PC. Your phone only shows SillyTavern in the browser. Nothing is opened to the internet.

1. Install **Tailscale** on the PC and on the phone, log in to the same account on both: https://tailscale.com/download
2. On the PC, enable HTTPS for your tailnet (Tailscale admin console → DNS → HTTPS certificates), then run in a terminal:
   `tailscale serve --bg 8000`
   This serves SillyTavern only inside your tailnet at `https://<pc-name>.<tailnet>.ts.net`. Never use `tailscale funnel` (that would be public).
3. SillyTavern must accept the tailnet: in `apps\SillyTavern\config.yaml` keep `listen: false` (serve forwards from localhost) and add your Tailscale host to `hostWhitelist` if SillyTavern blocks it. Restart with LocalTale Stop → LocalTale Start.
4. On the phone open the `https://...ts.net` address. HTTPS matters: without it the browser blocks the microphone and Call Mode cannot listen.
5. Add it to the home screen. The UI Bar gives big buttons; Call Mode works with the phone's mic and speaker.

**Tips:** iPhone volume after dictation can drop; raise it with the hardware buttons once. If voice stutters on mobile data, use Wi-Fi.
