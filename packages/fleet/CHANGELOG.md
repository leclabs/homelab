# @leclabs/fleet

## 0.1.0

### Minor Changes

- 4290e7c: A general CLI that applies one opinionated baseline to the host it runs on, with mise bootstrap as its engine: `fleet init`, `fleet config get|set`, `fleet apply` (the user layer), `sudo fleet apply --machine` (the machine layer), `fleet update`, and a `fleet verify` stub. It installs a daily self-update timer, and the layers `docker` and `nvidia` are opt-in through `~/.config/fleet/host.toml`.
