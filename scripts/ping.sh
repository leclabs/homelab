#!/bin/sh
# A job's heartbeat to the Worker `uptime` (design/decisions/0012):
#   sh scripts/ping.sh <job>
# signs `uptime-ping\n<job>\n<unix seconds>` with the Ed25519 private key in
# $UPTIME_PING_KEY (PKCS#8 DER in base64, stacks/backup/secrets.sops.env) and
# POSTs it to $UPTIME_URL/ping/<job>. Needs openssl 3, curl and base64.
set -eu

job=${1:?usage: ping.sh <job>}
: "${UPTIME_PING_KEY:?UPTIME_PING_KEY is not set}"
url=${UPTIME_URL:-https://uptime.leclabs.ai}

umask 077
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT

timestamp=$(date +%s)
printf 'uptime-ping\n%s\n%s' "$job" "$timestamp" >"$dir/message"
printf '%s' "$UPTIME_PING_KEY" | base64 -d >"$dir/key.der"
signature=$(openssl pkeyutl -sign -rawin -keyform DER -inkey "$dir/key.der" -in "$dir/message" | base64 | tr -d '\n')

[ -n "$signature" ] || { echo "error: signing failed" >&2; exit 1; }

curl -fsS --max-time 30 --retry 2 -X POST \
  -H "X-Ping-Timestamp: $timestamp" \
  -H "X-Ping-Signature: $signature" \
  "$url/ping/$job" >/dev/null
