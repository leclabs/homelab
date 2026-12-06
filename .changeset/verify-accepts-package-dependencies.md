---
'@leclabs/fleet': patch
---

`fleet verify` no longer warns of a command that a declared Homebrew package's dependency provides behind a declared one: what a declared package depends on, directly or through other packages, is the baseline's own. On a Mac, the commands of `python@3.15`, which `podman-compose` brings, no longer draw warnings nothing could clear. verify reads each package's dependencies from the `INSTALL_RECEIPT.json` in `/opt/homebrew/opt/<package>`; a copy no declared package brought still draws its warning.
