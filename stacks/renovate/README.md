# renovate

Renovate, the nightly pull requests for every dependency this repository pins
(`design/decisions/0005`): a new tag or digest of an image, a new version of a
GitHub Action, a mise tool or an npm package opens one PR, so a security update
arrives as a diff to review.

| Service    | Runs                                                                     |
| ---------- | ------------------------------------------------------------------------ |
| `renovate` | one-shot: the Renovate image, pinned by tag and digest, no Docker socket |

| File               | Holds                                                                                                                                                               |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `compose.yaml`     | the service: every capability dropped, `no-new-privileges`, the repository, platform and git author in its environment                                              |
| `secrets.sops.env` | `RENOVATE_TOKEN` (a fine-grained GitHub token for `leclabs/homelab` alone) and `UPTIME_PING_KEY` (the heartbeat's signing key), encrypted (`design/decisions/0006`) |

What Renovate updates is `renovate.json` at the repository root, read from the
default branch: `config:recommended`, digests pinned, the Dependency Dashboard
on, PR titles `chore(deps): …` (commitlint's conventional type), no automerge,
no hourly cap on PRs (a nightly run would otherwise open two).
Its managers are docker-compose, dockerfile, github-actions, mise and npm
(pnpm's lockfile). A change to the config takes effect once it is on `main`.
`RENOVATE_ONBOARDING` is `false`: the config is committed, so no onboarding PR
is opened, and a repository without `renovate.json` is skipped.

Renovate's own image is among the pins, so it updates itself by PR like the
rest.

## The token

A fine-grained personal access token, resource owner `leclabs`, repository
`leclabs/homelab` only:

| Permission                                 | Access       | Why                                         |
| ------------------------------------------ | ------------ | ------------------------------------------- |
| Contents, Pull requests, Issues, Workflows | read & write | branches, PRs, the Dashboard issue, actions |
| Commit statuses, Metadata                  | read         | PR status, repository metadata              |

Renovate warns that it cannot read vulnerability alerts: that needs
`Dependabot alerts: read`, which the token does not hold. Security updates come
from OSV instead (`osvVulnerabilityAlerts` in `renovate.json`), whose PRs are
titled `… [security]`.

To rotate it, create a new token, `sops edit stacks/renovate/secrets.sops.env`,
and revoke the old one.

## Run by hand

```sh
mise run renovate
```

decrypts the secrets into the process and runs the container. Its log (JSON,
`LOG_FORMAT`) is the task's output. Renovate exits 0 for a repository it
skipped, such as one with no `renovate.json` on the default branch, so the
task decides for itself: it exits non-zero, and systemd retries, unless the
log holds exactly one `Repository finished` line with `"result":"done"` and
`"enabled":true`, and the container exited 0. Only a run that passes sends the
signed heartbeat for the job `renovate` (`scripts/ping.sh`) to the Worker
`uptime` (`workers/uptime`), which emails lex when none has arrived within
26 h. A failed ping only warns.

A dry run that changes nothing on GitHub:

```sh
sops exec-env stacks/renovate/secrets.sops.env \
  'docker compose -f stacks/renovate/compose.yaml run --rm -T -e RENOVATE_DRY_RUN=full renovate'
```

Add `-e LOG_LEVEL=debug` for the packages found, each branch and each PR
title. Check the config with the image's validator:

```sh
docker run --rm -v "$PWD/renovate.json:/renovate.json:ro" --entrypoint renovate-config-validator \
  renovate/renovate:<tag> --strict /renovate.json
```

## Schedule

`mise run timers` installs `units/homelab-renovate.service` and `.timer`
beside the backup's: nightly at 04:00 with up to 30 minutes' random delay (the
backup runs at 02:30), a missed run catching up at the next start. The service
waits up to five minutes for Docker and retries a failed run every 10 minutes,
at most four times in 2 hours, as the backup's does.

```sh
systemctl --user list-timers 'homelab-*'
journalctl --user -u homelab-renovate.service
```

## Why the root filesystem is writable

Renovate installs the tools a lockfile update needs (node, pnpm) under
`/opt/containerbase` at run time. The image makes that directory writable to
group root (gid 0), and its user, uid 12021, belongs to that group. The
container is removed at the end of the run, so nothing persists, and it holds
no capability and no Docker socket.
