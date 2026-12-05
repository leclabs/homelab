# 0011. The fleet tool applies an opinionated baseline on the host it runs on

Decided 2026-12-04, amended 2026-12-05.

- `@leclabs/fleet` (`packages/fleet`) is a general CLI on npm, usable by
  anyone: it applies one baseline to localhost with `mise bootstrap` as its
  engine. It holds no ssh, no inventory, and nothing specific to one operator
  or host: hub keys, git identity and an operator's agent settings (permission
  modes, model roles) stay with the operator.
- Install: a curl-able `install.sh` installs mise, then
  `mise use -g npm:@leclabs/fleet` and `fleet init`.
- Each host's own configuration, `~/.config/fleet/host.toml` (icon,
  wallpaper, opt-in layers such as `nvidia` and `docker`), is local to it,
  outside the repository.
- Fleet owns the paths its baseline links. `fleet apply` takes them over,
  first copying each replaced file to `~/.local/share/fleet/backups/<time>/`
  (mise's own `--force-dotfiles` keeps none); a user's own settings go where
  the baseline leaves room (e.g. `~/.gitconfig`).
- The user layer is every bootstrap part that needs no root: `fleet apply`,
  which never prompts for a password. The machine layer is every part that
  needs root: `fleet apply --machine`, which asks sudo for itself. `compose`
  and `ssh` are in neither, since the baseline declares neither.
- Current means upgraded: a user-level timer (systemd, launchd) runs
  `fleet update && fleet apply --upgrade` daily; the operator runs
  `fleet apply --machine --upgrade` for packages.
- Releases go to npm through changesets; a host follows `latest` or pins a
  version. `fleet verify` is the acceptance check.
- A hub's whole role is one instruction per host, kept in the vault:
  `ssh <host> 'fleet config set … && fleet update && fleet apply'`, plus the
  operator's own files (ssh trust, git identity, agent settings).

Why: the vault's mise tasks pushed configuration over ssh from a hub; a tool
that applies itself and updates on a timer keeps every host current without a
hub. It is new work, using the vault's `leclabs/fleet` as material, with no
compatibility to keep.
