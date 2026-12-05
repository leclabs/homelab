---
"@leclabs/fleet": patch
---

`install.sh` installs node and `npm:@leclabs/fleet` with `allow_low_downloads`, which mise's npm backend requires for a package first published under 30 days ago, and `fleet update` keeps it. `fleet --version` prints the installed version.
