#!/bin/bash
# Refreshes the list of throwaway e-mail domains. Deploy afterwards.
set -euo pipefail
cd "$(dirname "$0")/.."
TMP=$(mktemp); trap 'rm -f "$TMP"' EXIT
curl -sfL -m 60 https://raw.githubusercontent.com/disposable-email-domains/disposable-email-domains/main/disposable_email_blocklist.conf | grep -E '^[a-z0-9.-]+$' > "$TMP"
[ "$(wc -l < "$TMP")" -gt 3000 ] && ! grep -qxE 'gmail\.com|hotmail\.com|outlook\.com|icloud\.com' "$TMP"
cat "$TMP" > disposable.txt
wc -l disposable.txt
