#!/bin/sh
# The nightly Renovate run (design/decisions/0005), from the repo root on the
# stack host by `mise run renovate`: one container that reads renovate.json
# from the default branch of leclabs/homelab, opens or updates a pull request
# per new tag or digest of what the repository pins, and keeps the Dependency
# Dashboard issue.
#
# Renovate exits 0 for a repository it skipped (no renovate.json on the default
# branch: result `disabled-no-config`) or failed on. The run counts as done, and
# earns the heartbeat, only when its log (JSON, one line per message) holds
# exactly one `Repository finished` line, with `"result":"done"` and
# `"enabled":true`; any other run exits non-zero so that systemd retries.
set -eu

secrets=stacks/renovate/secrets.sops.env
compose=stacks/renovate/compose.yaml

# Decrypt once into this process's environment (design/decisions/0006) and run
# again inside it.
if [ -z "${RENOVATE_TOKEN:-}" ]; then
  exec sops exec-env "$secrets" 'sh scripts/renovate.sh'
fi

dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT

# The log passes through tee, whose status would be the pipeline's: the
# container's own exit code goes to a file.
{
  code=0
  docker compose -f "$compose" run --rm -T renovate || code=$?
  echo "$code" >"$dir/code"
} | tee "$dir/log"

code=$(cat "$dir/code")
if [ "$code" != 0 ]; then
  echo "error: renovate exited with status $code" >&2
  exit "$code"
fi

finished='"msg":"Repository finished"'
lines=$(grep -cF "$finished" "$dir/log" || true)
if [ "$lines" != 1 ] ||
  ! grep -F "$finished" "$dir/log" | grep -F '"result":"done"' | grep -qF '"enabled":true'; then
  echo "error: renovate did not process the repository (a repository skipped or failed exits 0); no heartbeat" >&2
  exit 1
fi

# Heartbeat to the Worker `uptime` (design/decisions/0012): the run has
# succeeded here. A failed ping only warns; the Worker alerts when no heartbeat
# arrives within 26 h. UPTIME_PING_KEY is in this process's environment, not the
# container's.
sh scripts/ping.sh renovate || echo "warning: the heartbeat ping failed" >&2
