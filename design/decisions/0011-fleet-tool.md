# 0011. The fleet tool applies an opinionated baseline on the host it runs on

Decided 2026-12-04.

- `@leclabs/fleet` (`packages/fleet`) is a general CLI on npm, usable by
  anyone: it applies one baseline to localhost with mise as its engine. It
  holds no ssh and no inventory.
- Install: a curl-able `install.sh` installs mise, then
  `mise use -g npm:@leclabs/fleet` and `fleet init`.
- Each host's own configuration (icon, wallpaper, opt-in layers such as
  `nvidia` and `docker`) is local to it, outside the repository.
- A user-level timer (systemd, launchd) runs `fleet update && fleet apply` for
  the user layer, which needs no sudo. The machine layer (apt, Docker, NVIDIA)
  runs when the operator runs `sudo fleet apply --machine`.
- Releases go to npm through changesets; a host follows `latest` or pins a
  version. `fleet verify` is the acceptance check.
- A hub's whole role is one instruction, kept in the vault:
  `ssh <host> 'fleet config set … && fleet update && fleet apply'`.

Why: the vault's mise tasks pushed configuration over ssh from a hub; a tool
that applies itself and updates on a timer keeps every host current without a
hub. It is new work, using the vault's `leclabs/fleet` as material, with no
compatibility to keep.
