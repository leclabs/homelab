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
`mise use --path ~/.config/mise/config.toml npm:@leclabs/fleet[allow_low_downloads=true,node=lts]`,
then runs `fleet init`. The entry always goes to `config.toml`, never to
`config.local.toml`, which stays yours. mise guards npm installs twice, and `install.sh` answers both for fleet:
see [Installing from npm](#installing-from-npm). Flags
after `--` go to `fleet init`:

```sh
curl -fsSL <url> | sh -s -- --icon 🔥 --layers docker
```

- `FLEET_VERSION=<version>` pins a version; fleet follows `latest` otherwise,
  and a new release the day it is published.
  `fleet --version` prints the installed one.
- `FLEET_SOURCE=<path to a packed tarball>` installs that tarball instead of
  the package from npm, to try a build before it is published.

### Installing from npm

mise's npm backend has two guards, and both apply to fleet:

- mise's reputation check for npm packages refuses a package with fewer weekly
  downloads than `lowDownloadThreshold` (1000 by default), a name similar to a
  popular package, or a newly registered name (under 30 days, as measured),
  unless the tool entry sets `allow_low_downloads = true`. `install.sh` sets it,
  and the global config keeps it, so `fleet update` (`mise upgrade`) keeps it
  too. It is a permanent setting for fleet, not a 30-day one: a small package
  stays under the download threshold.
- mise hides each new npm version for 24 hours after it is published
  (`minimum_release_age`). fleet is exempt: it is leclabs' own package, so a
  fresh install of `latest` and the daily `fleet update` take a release as soon
  as it is published, with no day's lag. `install.sh` lists it in
  `minimum_release_age_excludes` in `config.toml` and in the environment of its
  `mise use`, and the base layer lists it too, so every host that applies the
  baseline keeps the exemption for the daily `fleet update`. Every other tool
  keeps the delay.

fleet runs on node, and mise's npm backend installs node for its own use only,
so the tool entry sets `node=lts`: fleet has its own node, and a node you
declare globally stays as it is.

Prerequisites on a minimal image: `curl`, `git` and `ca-certificates` for
`install.sh` and `fleet apply`, and `libatomic1` for the node that mise
installs. A desktop or server install has them; `fleet apply --machine`
installs git and libatomic1.

Then:

```sh
fleet apply --machine   # packages, system files, accounts: asks sudo
fleet apply             # dotfiles, tools, shell, timer: your own user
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
| `base`      | every host        | CLI toolkit, runtimes, git, containers (podman), the shell, prompt, terminal and editor dotfiles, and the installers of Claude Code and omp                                                |
| `linux`     | Linux             | apt sources and packages, apps from snap and flatpak, pnpm's home, the self-update timer                                                                                                   |
| `macos`     | macOS             | casks, the GNU userland under g-names, the Command Line Tools, the Dock, pointer and shortcuts, the self-update agent                                                                      |
| `macos-x64` | Intel Mac         | the formulae mise's brew manager skips on Intel, from their vendors' release builds                                                                                                        |
| `nvidia`    | `layers` lists it | the driver Ubuntu recommends for the GPU, NVIDIA's container toolkit, a visible boot menu; Linux x64                                                                                       |
| `docker`    | `layers` lists it | Docker Engine, the CLI, containerd, the buildx and Compose plugins from Docker's apt repository; the user in group `docker`; `/etc/docker/daemon.json` with `"log-driver": "local"`; Linux |

## Commands

| Command                          | What it does                                                                                                                                                                                                                                                                                                                                 |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fleet init`                     | Creates `host.toml`, or completes the one there. Asks only what it cannot detect, and only on a terminal. Flags: `--icon`, `--wallpaper`, `--layers`.                                                                                                                                                                                        |
| `fleet config get <key>`         | Prints a key; a list prints comma-separated. Exits 1 when the key is not set.                                                                                                                                                                                                                                                                |
| `fleet config set <key> [value]` | Sets a key, or removes it when no value is given. `layers` takes a comma-separated list. The file is written only when the result is valid.                                                                                                                                                                                                  |
| `fleet apply`                    | The user layer. Renders the layers, saves and replaces the files it owns, runs the user parts of `mise bootstrap`, then applies the wallpaper. `--dry-run` writes nothing and shows the changes; `--upgrade` also upgrades the tools.                                                                                                        |
| `fleet apply --machine`          | The machine layer: the parts that need root. fleet asks sudo to run itself (`sudo <node> <fleet> apply --machine`), so the sudo on a stock Ubuntu, whose PATH holds no mise node, is enough. Also runs as `sudo fleet apply --machine` where fleet is on root's PATH. `--dry-run` shows the changes, `--upgrade` also upgrades the packages. |
| `fleet update`                   | Upgrades the fleet package through mise (`mise upgrade npm:@leclabs/fleet`), then mise (`mise self-update`). A mise that cannot update itself warns.                                                                                                                                                                                         |
| `fleet verify`                   | The acceptance check: exits 0 when the host matches the baseline, 1 naming each failure. Writes nothing. `--json` prints the report as one JSON object. See [The acceptance check](#the-acceptance-check).                                                                                                                                   |

## The acceptance check

`fleet verify` passes when:

1. Every entry of `mise bootstrap status --json`, the report `mise bootstrap
status --missing` exits on, is in an applied state: a package, tool,
   repository, dotfile or shell block `installed`, `applied` or `current`, the
   login shell `set`, a unit running as declared, a file, account or service
   with nothing planned. Anything else (`missing`, `differs`, `dirty`,
   `conflict`, `unknown`) fails, named. The account's `~/.config/mise` holds
   both layers, so a host that has had `fleet apply` but not `fleet apply
--machine` fails here, naming the missing packages. Only `skipped` entries
   are exempt: mise skips what the host cannot take (no snap or systemd user
   manager in a container; on an Intel Mac, the formulae mise's brew manager
   skips, whose replacements the `macos-x64` layer declares as tools).
2. Every command a declared package or tool provides resolves, symlinks
   followed, to that package or tool in an interactive shell (`zsh -ic`), a
   login shell (`zsh -lc`) and a non-interactive one (`zsh -c`, the shell
   `ssh <host> <command>` gets). Each runs with the base `PATH` sshd hands a
   shell, so what resolves is what the startup files give. A mise shim counts
   as the tool `mise which` names. The commands of Claude Code and omp must
   resolve under `~/.local`; Ubuntu's `batcat` and `fdfind` are also expected
   under their upstream names, `bat` and `fd`.
3. No alias or function hides a command; `ls`, `cat`, `top`, `stat`, `sed`,
   `date`, `grep` and `awk` run the OS's own program (`/usr/bin` or `/bin`);
   and the interactive shell starts without writing to stderr.
4. Where the `nvidia` layer is on, the driver Ubuntu recommends is installed and
   its version is the loaded kernel module's (`/proc/driver/nvidia/version`); a
   mismatch, which a reboot resolves, fails.

It warns, and still passes, for:

- a second copy of a declared tool on `PATH` (copies in the OS's directories and
  mise's shims are not reported, nor are those of a package a declared package
  depends on, directly or through other packages: the baseline brought it, as
  `podman-compose` brings `python@3.15`. verify learns a Homebrew package's
  dependencies from the `INSTALL_RECEIPT.json` in `/opt/homebrew/opt/<package>`;
  a package without a readable one counts as having none);
- a second `mise activate` outside mise's managed blocks;
- any other line in `~/.zshenv`, `~/.zprofile`, `~/.zshrc`, `~/.zlogin`,
  `~/.bashrc`, `~/.bash_profile` or `~/.profile`, outside mise's managed
  blocks, that changes `PATH` or loads a tool's setup, such as rustup's
  `. "$HOME/.cargo/env"`. A line the OS's own skeleton file (`/etc/skel`) has is
  the OS's, and comments and other lines you add are not reported.

Each line names the failure; warnings come first, marked `!`, then failures,
marked `✗`, then a count:

```
  ! [login] another node behind the declared one: /home/ada/.cargo/bin/node -> ...
  ✗ [interactive] sed is an alias hiding the declared command
  ✗ mise bootstrap status differs from the baseline:
      tools  yq  missing
118 commands checked, 2 failures, 1 warnings
```

With `--json` the report is one object: `ok`, `commands` (how many were
checked), and `failures` and `warnings`, each a list of `{ "check", "message" }`
where `check` is `bootstrap`, `resolution`, `shell`, `gpu` or `startup`. A check
that cannot run (mise is not installed) is reported the same way, on stdout,
with `commands` 0 and `check` `error`. The exit code is the same: 0 when all
pass, 1 otherwise.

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
| neither | `compose`, `ssh`                                                                   | Left out on purpose: the baseline declares no Compose project and no ssh trust (fleet holds no inventory and no hub).                                                                           |

The machine run on Linux creates the groups the rendered config declares
(`[bootstrap.groups.*]`, and each `groups` entry of `[bootstrap.users.*]`) that
`getent group` does not find, with `groupadd` (`--system` where declared
system), before it runs mise; `--dry-run` reports them instead. mise 2026.12
fails with `ENOENT` on a missing declared group where `/etc/nsswitch.conf` lists
`sss` for `group` ([LEARNINGS](LEARNINGS.md#a-declared-group-that-does-not-exist-fails-mise-where-nss-lists-sss)).

Three settings keep the scopes apart:

- The user run sets `MISE_SYSTEM_PACKAGES_SUDO=false`, so a step that needs root
  fails there instead of asking for a password. A timer never blocks on one.
- The machine run sets `MISE_SYSTEM_PACKAGES_MANAGERS` to `apt,snap` on Linux
  and `brew,brew-cask` on macOS, so `flatpak-user` apps install for the user in
  the user run and never for root.
- Both runs read the account's `~/.config/mise` through `MISE_CONFIG_DIR`, so
  `fleet apply --machine` configures the account that ran it, not root. What
  root writes there is handed back to that account.

On macOS the machine run's Homebrew steps rely on mise's own handling of
`sudo mise` (the prefix belongs to `SUDO_USER`); that path is not yet exercised
on a Mac.

`mise bootstrap` accepts 20 parts, and fleet pins them in one list
(`BOOTSTRAP_PARTS`): ten are the user's, eight the machine's, two left out. A
test holds the three lists disjoint and equal to it.

## Files fleet owns

The user layer links these files from the baseline, and replaces whatever the
host holds there:

- `~/.config/git/config`
- `~/.config/starship.toml`
- `~/.config/atuin/config.toml`
- `~/.config/ghostty/config.ghostty`
- `~/.config/ghostty/themes/LexLight` and `~/.config/ghostty/themes/LexDark`

`fleet apply` always takes them over, so the unattended timer never stalls on a
file of yours. It saves each file it replaces first, as it was, under
`~/.local/share/fleet/backups/<UTC time>/`, at its path relative to your home,
and prints where. To get one back, copy it over the link:

```sh
rm ~/.config/git/config
cp -a ~/.local/share/fleet/backups/<UTC time>/.config/git/config ~/.config/git/config
```

fleet takes the path over again on its next run, so a setting worth keeping
goes where the tool reads a second file. `mise bootstrap --force-dotfiles`
itself keeps no copy, which is why fleet saves them.

Your own settings go where the tool reads a second file, so fleet never meets
them:

- git: `~/.gitconfig`, which git reads after `~/.config/git/config`. The
  baseline sets no `user.name` or `user.email`; set yours there.
- Shell startup files (`~/.zshrc`, `~/.zshenv`, `~/.zprofile`): fleet writes
  only between its `# >>> mise:… >>>` markers; your lines outside them stay.
- Anything else in `~/.config/mise`: `config.toml`, `config.local.toml` and
  your own `conf.d` fragments, which fleet never rewrites.

A real file where fleet only links a command (`~/.local/bin/bat`, `fd`) is left
alone.

## Self-update

`fleet apply` declares a daily timer that runs `fleet update && fleet apply
--upgrade` as the user, so a host stays current, not only converged:
`dev.mise.fleet-update-daily.timer` (it runs `dev.mise.fleet-update.service`)
through `[bootstrap.linux.systemd.units]` on Linux, and a
`dev.mise.fleet-update` LaunchAgent at 04:00 on macOS. So the
user layer installs its own updater, and the timer needs no root. On a server
without a login session, `sudo loginctl enable-linger $USER` keeps the user's
systemd manager, and so the timer, running. The machine layer is not on the
timer: it runs when the operator runs `fleet apply --machine`, with
`--upgrade` to upgrade the packages too.

On a host with no systemd user manager (a container), mise skips the units and
ends its run with a follow-up note.

## Development

```sh
pnpm check                                    # build, lint, typecheck, tests, cratylus model check: the one check
packages/fleet/test/container.sh              # the user layer in an ubuntu:26.04 container
packages/fleet/test/container.sh --systemd    # ... with systemd, so the timer installs too; then both layers and fleet verify
packages/fleet/test/container.sh --machine    # the machine layer with docker, as a sudo user, then fleet verify
```

`test/container.sh` needs podman and the network. It packs the package and runs
in a fresh `ubuntu:26.04` container. The first two install the prerequisites as
root, then run `install.sh` and `fleet apply` as a user with no sudo, once on a
home that already holds a `~/.config/git/config` of its own. `--machine` boots
systemd, gives the user sudo and a `group: files systemd sss` NSS with no
`docker` group yet, runs `fleet apply --machine` with the docker
layer, and checks docker-ce is installed, the user is in `docker`, and
`/etc/docker/daemon.json` sets the `local` log driver. `--machine` then
applies the user layer and checks that `fleet verify` passes on the whole
baseline, docker's commands and services included, and fails once a declared
tool (yq) is removed, naming it. The `--systemd` run does the same with the
machine layer applied as root without docker.
