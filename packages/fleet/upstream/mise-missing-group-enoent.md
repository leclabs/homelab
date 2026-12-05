# Upstream report: mise-missing-group-enoent

Filed as https://github.com/jdx/mise/issues/16513 on 2026-12-05. When mise fixes it, fleet drops the group workaround in `src/groups.ts`.

## Title

`mise bootstrap` fails with `ENOENT: No such file or directory` on a declared group that does not exist, when `/etc/nsswitch.conf` lists `sss` for `group`

## Version

mise 2026.12.1 linux-x64 (2026-12-02), and 2026.12.2 linux-x64 (2026-12-03). Ubuntu 26.04.

## The nsswitch line

```
group:          files systemd sss
```

On the host where it was met (an Ubuntu 26.04 desktop) the line holds `systemd` and `sss`. In a container, `libnss-sss` with no sssd running is enough; `files systemd` alone does not reproduce it, and neither does `files`.

## Minimal config

`~/.config/mise/config.toml`:

```toml
[bootstrap.groups.nosuchgrp]
system = true
```

## Reproduction

```sh
podman run --rm docker.io/library/ubuntu:26.04 sh -c '
  apt-get update -qq
  apt-get install -y -qq --no-install-recommends curl ca-certificates libnss-sss
  curl -fsSL https://mise.run | MISE_VERSION=v2026.12.1 sh
  sed -i "s/^group:.*/group:          files sss/" /etc/nsswitch.conf
  mkdir -p ~/.config/mise
  printf "[bootstrap.groups.nosuchgrp]\nsystem = true\n" > ~/.config/mise/config.toml
  ~/.local/bin/mise bootstrap plan --unprivileged'
```

## Observed

```
mise ERROR ENOENT: No such file or directory
mise ERROR Version: 2026.12.1 linux-x64 (2026-12-02)
```

With `MISE_VERBOSE=1` the error is reported at `crates/mise-system/src/accounts.rs:351`. `getent group nosuchgrp` exits 2 (not found) on the same host. A config that declares a group that exists (`[bootstrap.groups.root]`) plans `unchanged`, and with `group: files` the missing group plans `create  group:nosuchgrp  absent  present`.

`mise bootstrap` (apply) fails the same way, so a host whose NSS has `sss` cannot create a declared group with mise.

## Expected

The group is absent, so the plan holds `create  group:nosuchgrp  absent  present`, and `mise bootstrap` creates it with `groupadd --system nosuchgrp`, as it does with `group: files`.

## Likely cause

The group lookup (a `getgrnam`-style call) answers "not found" while `errno` holds `ENOENT`: the `sss` NSS module leaves `ENOENT` in `errno` when it has no sssd to ask, and glibc returns NULL for a group that is not found. A caller that reads `errno` after a NULL result takes that for an error. POSIX leaves `errno` unchanged or zero for a name that is not found, and sets it only for a failure, so a lookup that returns NULL with `errno` `ENOENT` (or `ESRCH`, `EBADF`, `EPERM`) is "not found", not an error. This is an inference from the symptom, not read from mise's source.

## Workaround

Create the group before running mise: `getent group nosuchgrp || groupadd --system nosuchgrp`.
