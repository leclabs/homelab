# @leclabs/fleet

## 0.1.4

### Patch Changes

- d802f7a: `fleet verify` no longer warns of a command that a declared Homebrew package's dependency provides behind a declared one: what a declared package depends on, directly or through other packages, is the baseline's own. On a Mac, the commands of `python@3.15`, which `podman-compose` brings, no longer draw warnings nothing could clear. verify reads each package's dependencies from the `INSTALL_RECEIPT.json` in `/opt/homebrew/opt/<package>`; a copy no declared package brought still draws its warning.

## 0.1.3

### Patch Changes

- 4d0029d: fleet is exempt from mise's 24 h hold on new npm versions (`minimum_release_age`), so a fresh install of `latest` and the daily `fleet update` take a release as soon as it is published. `install.sh` writes `minimum_release_age_excludes = ["npm:@leclabs/fleet"]` to `~/.config/mise/config.toml` and runs its `mise use` with the exemption in the environment; the base layer carries the same setting on every host. Every other tool keeps the delay.

## 0.1.2

### Patch Changes

- 334e30b: `fleet apply` takes over a host whose owned paths are links to files that no longer exist: it saves each such link as a link, where it crashed with ENOENT before. `install.sh` writes the fleet entry to `~/.config/mise/config.toml` always, so it no longer lands in the user's `config.local.toml`.
- 4e0936b: `fleet apply --machine` creates the groups the rendered config declares and the host lacks, with `groupadd`, before it runs mise, and a dry run reports them. mise 2026.12 fails `bootstrap` with `ENOENT` on a missing declared group where `/etc/nsswitch.conf` lists `sss` for `group`, as on an Ubuntu desktop managed with sssd.

## 0.1.1

### Patch Changes

- b1d7327: `install.sh` installs `npm:@leclabs/fleet` with `allow_low_downloads` (mise's reputation check for npm packages) and its own `node`, and without touching a node declared globally; `fleet update` keeps both. `fleet --version` prints the installed version.

## 0.1.0

### Minor Changes

- 4290e7c: A general CLI that applies one opinionated baseline to the host it runs on, with mise bootstrap as its engine: `fleet init`, `fleet config get|set`, `fleet apply` (the user layer), `sudo fleet apply --machine` (the machine layer), `fleet update`, and a `fleet verify` stub. It installs a daily self-update timer, and the layers `docker` and `nvidia` are opt-in through `~/.config/fleet/host.toml`.
