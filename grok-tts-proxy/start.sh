#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
if [[ -z "${XAI_API_KEY:-}" ]]; then
  echo "Set XAI_API_KEY in the environment before starting the proxy." >&2
  echo "Do not put the key in a file in this folder." >&2
  exit 1
fi
exec node grok_tts_proxy.js "$@"
