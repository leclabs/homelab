---
"@leclabs/fleet": patch
---

`install.sh` installs `npm:@leclabs/fleet` with `allow_low_downloads` and its own `node`, which mise's npm backend needs, and without touching a node declared globally; `fleet update` keeps it. `fleet --version` prints the installed version.
