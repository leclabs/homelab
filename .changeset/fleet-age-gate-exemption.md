---
"@leclabs/fleet": patch
---

fleet is exempt from mise's 24 h hold on new npm versions (`minimum_release_age`), so a fresh install of `latest` and the daily `fleet update` take a release as soon as it is published. `install.sh` writes `minimum_release_age_excludes = ["npm:@leclabs/fleet"]` to `~/.config/mise/config.toml` and runs its `mise use` with the exemption in the environment; the base layer carries the same setting on every host. Every other tool keeps the delay.
