#!/bin/sh
# The nightly Renovate run (design/decisions/0005), from the repo root on the
# stack host by `mise run renovate`: one container that reads renovate.json
# from the default branch of leclabs/homelab, opens or updates a pull request
# per new tag or digest of what the repository pins, and keeps the Dependency
# Dashboard issue.
set -eu

secrets=stacks/renovate/secrets.sops.env
compose=stacks/renovate/compose.yaml

# Decrypt once into this process's environment (design/decisions/0006) and run
# again inside it.
if [ -z "${RENOVATE_TOKEN:-}" ]; then
  exec sops exec-env "$secrets" 'sh scripts/renovate.sh'
fi

docker compose -f "$compose" run --rm -T renovate

# Heartbeat to the Worker `uptime` (design/decisions/0012): the run has
# succeeded here. A failed ping only warns; the Worker alerts when no heartbeat
# arrives within 26 h. UPTIME_PING_KEY is in this process's environment, not the
# container's.
sh scripts/ping.sh renovate || echo "warning: the heartbeat ping failed" >&2
