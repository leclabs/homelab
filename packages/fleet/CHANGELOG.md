# @leclabs/fleet

## 0.1.1

### Patch Changes

- b1d7327: `install.sh` installs `npm:@leclabs/fleet` with `allow_low_downloads` (mise's reputation check for npm packages) and its own `node`, and without touching a node declared globally; `fleet update` keeps both. `fleet --version` prints the installed version.

## 0.1.0

### Minor Changes

- 4290e7c: A general CLI that applies one opinionated baseline to the host it runs on, with mise bootstrap as its engine: `fleet init`, `fleet config get|set`, `fleet apply` (the user layer), `sudo fleet apply --machine` (the machine layer), `fleet update`, and a `fleet verify` stub. It installs a daily self-update timer, and the layers `docker` and `nvidia` are opt-in through `~/.config/fleet/host.toml`.
