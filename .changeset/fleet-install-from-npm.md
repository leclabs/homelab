---
"@leclabs/fleet": patch
---

`install.sh` installs `npm:@leclabs/fleet` with `allow_low_downloads` (mise's reputation check for npm packages) and its own `node`, and without touching a node declared globally; `fleet update` keeps both. `fleet --version` prints the installed version.
