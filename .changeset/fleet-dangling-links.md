---
'@leclabs/fleet': patch
---

`fleet apply` takes over a host whose owned paths are links to files that no longer exist: it saves each such link as a link, where it crashed with ENOENT before. `install.sh` writes the fleet entry to `~/.config/mise/config.toml` always, so it no longer lands in the user's `config.local.toml`.
