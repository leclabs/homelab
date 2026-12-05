# @leclabs/fleet

`fleet` applies one opinionated baseline to the host it runs on, with
`mise bootstrap` as its engine: the same shell, prompt, terminal, editor, apps
and commands on every host. It holds no ssh, no inventory and no hub: a host
applies the baseline to itself and keeps itself current on a daily timer.

Decision: [0011](../../design/decisions/0011-fleet-tool.md). What the baseline
learned the hard way: [LEARNINGS.md](LEARNINGS.md).

## Install

```sh
curl -fsSL https://raw.githubusercontent.com/leclabs/homelab/main/packages/fleet/install.sh | sh
```

`install.sh` installs mise if it is absent (`curl https://mise.run | sh`), then
`mise use -g npm:@leclabs/fleet`, then runs `fleet init`. Flags after `--` go to
`fleet init`:

```sh
curl -fsSL <url> | sh -s -- --icon 🔥 --layers docker
```

- `FLEET_VERSION=<version>` pins a version; fleet follows `latest` otherwise.
- `FLEET_SOURCE=<path to a packed tarball>` installs that tarball instead of
  the package from npm, to try a build before it is published.

Prerequisites on a minimal image: `curl`, `git` and `ca-certificates` for
`install.sh` and `fleet apply`, and `libatomic1` for the node that mise
installs. A desktop or server install has them; `sudo fleet apply --machine`
installs git and libatomic1.

Then:

```sh
sudo fleet apply --machine   # packages, system files, accounts: needs root
fleet apply                  # dotfiles, tools, shell, timer: your own user
```

Either order works; the machine layer first installs what the user layer
links (bat, fd, zsh, git).

## host.toml

`~/.config/fleet/host.toml` holds what is this host's own. It stays on the host
and never goes in a repository. `fleet init` creates it; every key is
validated, and an unknown key is an error.

| Key         | Value                                                                    | Effect                                                                                                     |
| ----------- | ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| `icon`      | one emoji with emoji presentation (no variation selector, so 🔥, not ❤️) | The prompt shows it before the host name. Default 💻.                                                      |
| `wallpaper` | an http(s) URL, or a path: absolute or under `~/`                        | Applied by `fleet apply` on GNOME and macOS; a URL is downloaded once to `~/.local/share/fleet/wallpaper`. |
| `layers`    | a list of opt-in layers: `nvidia`, `docker`                              | The layers this host adds to the baseline.                                                                 |

```toml
icon = "🔥"
wallpaper = "https://example.com/forge.jpg"
layers = ["nvidia", "docker"]
```

The OS layers are never listed: `linux` on Linux, `macos` on macOS, and
`macos-x64` as well on an Intel Mac. A layer the host cannot take (`docker` or
`nvidia` on macOS, `nvidia` on arm64) is an error, not a silent omission.

## Layers

fleet renders each layer as a folder fragment under
`~/.config/mise/conf.d/fleet-<layer>/`, and writes `fleet-host/` for what
depends on the account. Folders named `fleet-*` are fleet's to rewrite on every
run, and fleet removes the one of a layer the host dropped; every other file in
`~/.config/mise`, `config.toml` and your own `conf.d` fragments included, is
yours and left alone.

| Layer       | When              | Holds                                                                                                                                                                                      |
| ----------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `base`      | every host        | CLI toolkit, runtimes, git, containers (podman), the shell, prompt, terminal and editor dotfiles, Claude Code and omp                                                                      |
| `linux`     | Linux             | apt sources and packages, apps from snap and flatpak, pnpm's home, the self-update timer                                                                                                   |
| `macos`     | macOS             | casks, the GNU userland under g-names, the Command Line Tools, the Dock, pointer and shortcuts, the self-update agent                                                                      |
| `macos-x64` | Intel Mac         | the formulae mise's brew manager skips on Intel, from their vendors' release builds                                                                                                        |
| `nvidia`    | `layers` lists it | the driver Ubuntu recommends for the GPU, NVIDIA's container toolkit, a visible boot menu; Linux x64                                                                                       |
| `docker`    | `layers` lists it | Docker Engine, the CLI, containerd, the buildx and Compose plugins from Docker's apt repository; the user in group `docker`; `/etc/docker/daemon.json` with `"log-driver": "local"`; Linux |

## Commands

| Command                          | What it does                                                                                                                                          |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fleet init`                     | Creates `host.toml`, or completes the one there. Asks only what it cannot detect, and only on a terminal. Flags: `--icon`, `--wallpaper`, `--layers`. |
| `fleet config get <key>`         | Prints a key; a list prints comma-separated. Exits 1 when the key is not set.                                                                         |
| `fleet config set <key> [value]` | Sets a key, or removes it when no value is given. `layers` takes a comma-separated list. The file is written only when the result is valid.           |
| `fleet apply`                    | The user layer. Renders the layers, runs the user parts of `mise bootstrap`, then applies the wallpaper. `--dry-run` shows the changes.               |
| `sudo fleet apply --machine`     | The machine layer: the parts that need root. `--dry-run` shows the changes. Refuses to run without root.                                              |
| `fleet update`                   | Upgrades the fleet package through mise (`mise upgrade npm:@leclabs/fleet`), then mise (`mise self-update`). A mise that cannot update itself warns.  |
| `fleet verify`                   | A stub: prints `not yet implemented` and exits 0. A later task builds the acceptance check.                                                           |

## The user and machine split

`mise bootstrap` applies its parts in a fixed order (`mise bootstrap --help`,
[Bootstrap](https://mise.jdx.dev/bootstrap.html)). fleet hands each scope an
explicit `--only` list, so a part mise adds later is in neither scope until
someone places it. The split follows what each part changes, from mise's pages
for it:

| Scope   | Parts                                                                              | Why                                                                                                                                                                                             |
| ------- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| user    | `plugins`, `repos`, `dotfiles`, `mise-shell-activate`, `tools`, `settings`, `task` | They write the account's home and mise's own directories.                                                                                                                                       |
| user    | `macos-defaults`, `macos-launchd-agents`, `linux-systemd-units`                    | Preferences, LaunchAgents and `systemctl --user` units belong to the user; [systemd user units](https://mise.jdx.dev/bootstrap/systemd.html) run as you.                                        |
| machine | `accounts`                                                                         | `useradd`, `groupadd` and `dscl` need root ([accounts](https://mise.jdx.dev/bootstrap/accounts.html)).                                                                                          |
| machine | `files`                                                                            | System files and directories with an owner, under `/etc` ([files](https://mise.jdx.dev/bootstrap/files.html)).                                                                                  |
| machine | `packages`                                                                         | apt and snap need root; Homebrew creates its prefix with sudo, and casks may need it ([packages](https://mise.jdx.dev/bootstrap/packages/)). Hooks `pre-packages` and `post-packages` run here. |
| machine | `services`, `firewall`                                                             | System services and the host firewall need root.                                                                                                                                                |
| machine | `user`                                                                             | The login shell: mise adds it to `/etc/shells`, then runs `chsh` for `SUDO_USER` ([shell](https://mise.jdx.dev/bootstrap/shell.html)).                                                          |
| machine | `macos-launchd-daemons`, `final-hook`                                              | LaunchDaemons run as root; the `final` hook regenerates the boot menu on an NVIDIA host.                                                                                                        |
| neither | `compose`                                                                          | The baseline declares no Compose project.                                                                                                                                                       |

Three settings keep the scopes apart:

- The user run sets `MISE_SYSTEM_PACKAGES_SUDO=false`, so a step that needs root
  fails there instead of asking for a password. A timer never blocks on one.
- The machine run sets `MISE_SYSTEM_PACKAGES_MANAGERS` to `apt,snap` on Linux
  and `brew,brew-cask` on macOS, so `flatpak-user` apps install for the user in
  the user run and never for root.
- Both runs read the account's `~/.config/mise` through `MISE_CONFIG_DIR`, so
  `sudo fleet apply --machine` configures the account that ran `sudo`, not root.
  What root writes there is handed back to that account.

On macOS the machine run's Homebrew steps rely on mise's own handling of
`sudo mise` (the prefix belongs to `SUDO_USER`); that path is not yet exercised
on a Mac.

## Self-update

`fleet apply` declares a daily timer that runs `fleet update && fleet apply` as
the user: `dev.mise.fleet-update.timer` through `[bootstrap.linux.systemd.units]`
on Linux, and a `dev.mise.fleet-update` LaunchAgent at 04:00 on macOS. So the
user layer installs its own updater, and the timer needs no root. On a server
without a login session, `sudo loginctl enable-linger $USER` keeps the user's
systemd manager, and so the timer, running. The machine layer is not on the
timer: it runs when the operator runs `sudo fleet apply --machine`.

On a host with no systemd user manager (a container), mise skips the units and
ends its run with a follow-up note.

## Development

```sh
pnpm check                               # build, lint, typecheck, tests: the one check
packages/fleet/test/container.sh         # install and apply in an ubuntu:26.04 container
```

`test/container.sh` needs podman and the network. It packs the package, then in
a fresh `ubuntu:26.04` container installs the prerequisites as root and runs
`install.sh` and `fleet apply` as a user with no sudo.
