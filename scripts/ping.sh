#!/bin/sh
# A job's heartbeat to the Worker `uptime` (design/decisions/0012):
#   sh scripts/ping.sh <job>
# signs `uptime-ping\n<job>\n<unix seconds>` with the Ed25519 private key in
# $UPTIME_PING_KEY (PKCS#8 DER in base64, the job's stack secrets.sops.env) and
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
# The private key goes from the environment to openssl through pipes and never
# touches disk; only the message, which is not secret, is a file.
signature=$(printf '%s' "$UPTIME_PING_KEY" | base64 -d |
  openssl pkeyutl -sign -rawin -keyform DER -inkey /dev/stdin -in "$dir/message" |
  base64 | tr -d '\n')

[ -n "$signature" ] || { echo "error: signing failed" >&2; exit 1; }

curl -fsS --max-time 30 --retry 2 -X POST \
  -H "X-Ping-Timestamp: $timestamp" \
  -H "X-Ping-Signature: $signature" \
  "$url/ping/$job" >/dev/null
