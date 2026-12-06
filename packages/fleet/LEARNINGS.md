# Learnings

Each entry is a standing rule and the evidence behind it. The entries come from
the fleet this package grew out of, with its hosts left unnamed. `fleet verify`
is the acceptance check; where an entry names its check, the check holds that
rule.

## Installing

### One tool, one channel, per OS

A tool installed through two channels has two lifecycles: one updater moves
one copy, PATH order picks the other, and the failure surfaces as a version
nobody can explain. atuin once lived both in a kit-managed tarball and in the
copy its own installer put under `~/.atuin`; once the kit's copy migrated the
history database and was removed, Up ran the stale copy against the newer
database and failed with `migration ... missing in the resolved migrations`.
`fleet verify` enforces the rule: every command must resolve to its declared
channel, and other copies are reported as warnings. A copy that a declared
package's dependency provides is left out: the dependency moves with the
package that brought it, one channel, as `python@3.15` moves with
`podman-compose`.

### mise's npm backend guards a small or new package twice

mise's reputation check for npm packages refuses a package with fewer weekly
downloads than `lowDownloadThreshold` (1000 by default), a name similar to a
popular package, or a newly registered name (under 30 days, as measured),
unless the tool entry sets `allow_low_downloads = true`; and mise hides each
version for 24 hours after its release (`minimum_release_age`): `no versions
found for npm:@leclabs/fleet matching minimum_release_age (24h)`, which a fresh
install of `latest` met for 0.1.2 on the day it was published (measured). The
first option is permanent for fleet, since a small package stays under the
download threshold. `install.sh` writes it into the global tool entry, and
`mise upgrade npm:@leclabs/fleet` keeps it (measured).

The 24-hour delay guards against a release nobody has vetted yet. fleet is
leclabs' own package, and the delay made a fresh install and the daily update
lag a release by a day, so it is exempt: `minimum_release_age_excludes =
["npm:@leclabs/fleet"]` (lists from several config files combine; the
environment variable `MISE_MINIMUM_RELEASE_AGE_EXCLUDES` replaces the list).
The exemption stands in three places: the base layer's `[settings]`, so every
host that applies the baseline has it for the daily `fleet update`;
`config.toml`, where `install.sh` writes it, so a host that installed but has
not yet applied has it; and the environment of `install.sh`'s `mise use`, which
resolves `latest`. `install.sh` writes the setting with `mise settings add`
under `MISE_GLOBAL_CONFIG_FILE`, since `mise settings add` writes to
`config.local.toml` where that exists and `config.toml` does not (measured), the
defect `mise use --global` has too. A release now reaches a host the day it is
published; every other tool keeps the delay, and the reputation check is a
separate guard that stays.

mise's npm backend also installs node for its own use only: on a host with no
node, the package's bin failed with `exec: node: not found`. `install.sh`
therefore sets `node=lts` on the tool entry, `"npm:@leclabs/fleet" = {
version = "latest", allow_low_downloads = "true", node = "lts" }`, which gives
fleet its own node and leaves a global `node` the user declared alone; a global
`node@lts` would have repinned it.

### Shell hooks live only in managed blocks

Vendor installers append PATH exports and init hooks to `~/.zshrc`, `~/.bashrc`
and `~/.profile` under their own markers, and those lines outlive the tool. The
fleet writes shell configuration only through mise's managed blocks, an
installer that writes shell config is not used, and `fleet verify` warns of each
line outside the blocks that changes PATH or loads a tool's setup, a second
`mise activate` included, except the lines the OS's own skeleton files ship
(`/etc/skel` on Ubuntu). On one host, rustup's `. "$HOME/.cargo/env"` stood in
`~/.zshenv`, `~/.profile` and `~/.bashrc`, left by an install that predates the
fleet, while the check looked only for a second mise activation and passed; that
line now warns. Nothing else catches it: rustup's bin directory is the declared
rust's own, so its commands resolve as declared.

### mise owns /opt/homebrew without Homebrew

mise's `brew` and `brew-cask` managers download bottles and casks from
Homebrew's API and install them into `/opt/homebrew` themselves; mise never
runs `brew`. The two still share the prefix: Homebrew upgrades formulae mise
installed, and mise leaves casks Homebrew installed to Homebrew. A host that
keeps Homebrew therefore has two updaters; `fleet verify` does not check for
either.

### A Homebrew prefix has one owner

mise creates `/opt/homebrew` for the user whose run first needs it and installs
into it as that user ("run mise as the user who should own the prefix",
[brew](https://mise.jdx.dev/bootstrap/packages/brew.html)). On a Mac with two
accounts, the first account's run created it, and the second account's run
stopped at the one package it lacked, the font, which installs per account:
`/opt/homebrew is owned by <first> and not writable by <second>; mise will not
change the ownership of another user's Homebrew prefix`. So a host's packages
are one account's to install, the account that runs `sudo fleet apply
--machine`, and another account's run uses them. JetBrains Mono, which mise's
cask puts in the installing account's `~/Library/Fonts`, is then that account's
alone; Ghostty draws it anyway, because its binary embeds the font (the UTF-16
name `JetBrains Mono` appears 24 times in it).

### An Intel Mac takes its formulae from their vendors' release builds

mise's `brew` manager supports macOS only on Apple silicon (`/opt/homebrew`);
on an Intel Mac it skips every `brew:` entry as "only available on arm64 macos",
and every unprefixed package warns "no package manager is available", while
`brew-cask` still runs ([brew](https://mise.jdx.dev/bootstrap/packages/brew.html);
measured on an x86_64 MacBook Pro with mise 2026.11.10). Every cask the
fleet declares has an Intel build.

Homebrew is no way back. Intel macOS is Tier 3 "regardless of prefix", Homebrew
"has stopped building new bottles for Intel systems", so updated formulae build
from source, and it "will remove the ability to run Homebrew on Intel systems
in or after September 2027"; macOS Tahoe 26 is the last macOS for Intel. The
MacPorts it points to "does not provide a full set of binary packages for Intel
Tahoe" ([Support Tiers](https://docs.brew.sh/Support-Tiers)). On an Intel Mac
that still ran Homebrew, `brew upgrade` already failed with `podman: no bottle
available!`.

So an Intel Mac takes each formula from its vendor's release build through
mise's tool registry, the channel `[tools]` already uses for atuin, yq and
tmux, declared in the `macos-x64` layer, which fleet selects on Intel Macs
alone.
mise stays the one package manager, and the builds keep coming as long as the
vendors publish for x86_64 macOS. A Rust tool with no such build is compiled
from its vendor's crates.io source by mise's `cargo` backend: delta and atuin,
which the shell and git need. Otherwise a tool takes macOS's own program where
macOS has one (git from the Command Line Tools, bash, sed, awk, grep) and is
left out where it has none. On an x86_64 MacBook Pro, the registry had builds of
bat, dust, eza, fd, fzf, gh, git-lfs, jq, lazygit, neovim, ripgrep, shellcheck,
shfmt, starship, zoxide, yq and tmux; btop and podman have none, ffmpeg comes
only from conda, a second package manager, and bash, git, tree, gawk, gnu-sed,
grep and podman-compose have no registry entry. `coreutils` resolves to
uutils, a different program from GNU's, so the g-names are absent on Intel.

### A pkg cask that opens its app installs only in the console user's session

Tailscale's pkg ends with `open -a /Applications/Tailscale.app`, and a failed
open fails the install. Where the account that installs is the console user, the
open failed only while the old app still ran from the replaced bundle. Where
another account is the console user, the install failed both with the old app
running (`procNotFound`) and with it quit (`RBSRequestErrorDomain Code=5
"Launch failed."`), and succeeded inside the console user's session: `sudo
launchctl asuser <console user's uid> sudo -u <installer> -H mise bootstrap
packages apply brew-cask:tailscale-app --yes`, after quitting the running app.
That step asks for the sudo password again, since it starts a new session.
Quitting the app leaves the tunnel up: the network extension carries it. The
same held when the app was already the cask's version.

### A Mac moving to mise adopts its apps in place

When mise installs a cask and an app of that name is already in `/Applications`,
it replaces the bundle unless told to adopt it, and replacing a bundle can make
macOS drop the app's privacy grants
([brew-cask](https://mise.jdx.dev/bootstrap/packages/brew-cask.html)). Homebrew's
uninstaller removes only `/Applications` entries that resolve into its Cellar, so
cask apps survive it. `[bootstrap.brew] adopt = true` therefore moves a Mac's
apps under mise where they stand: running apps keep running and keep their
grants. A fresh Mac has nothing to adopt, so the setting changes nothing there.

### Uninstalling is destructive; it is never automated

An automated sweep once ran `apt-get purge` of docker on a DGX Spark: the purge took
two DGX OS packages that depend on docker, and the sweep's `rm -rf
/var/lib/docker` destroyed every image and volume. Removal is a deliberate
operator step on one host, removes the program, and keeps its data directory.

### Ubuntu's yq is a different program

The `yq` used everywhere is mikefarah's Go binary. Ubuntu's `yq` package is the
Python kislyuk implementation with a different grammar, so yq comes from mise's
registry, which resolves to mikefarah's release.

### A tool whose data only migrates forward runs one version everywhere

atuin migrates its history database on first use and cannot open one a newer
atuin migrated. One host's database had been written by the build from atuin's own
installer; Ubuntu 26.04 ships 18.8.0, which stopped at every prompt with
`migration 20260224000100 was previously applied but is missing in the resolved
migrations`, while the Macs ran 18.24.8. atuin therefore comes from `[tools]`,
atuin's own release at the same version on every host, and a version never goes
backwards on a host.

### A standard command's name goes only to a program that reads its flags the same way

A script, tool or agent that calls `stat`, `sed` or `date` expects the program
its OS documents, and it inherits its caller's PATH. With GNU's directories first
on a Mac's PATH, macOS-style calls fail: `stat -f %m` reads `%m` as a file
system, `sed -i ''` takes the empty argument as its script and leaves the file
unchanged, `date -v-1d` is an invalid option, and `mktemp -t demo` wants X's.
Mac-only scripts use these forms (a release script that bumps a version in
Cargo.toml with `sed -i ''`), and so do agents, which are told the platform is
darwin: recorded Claude Code sessions use `sed -i ''`, and omp's builtins translate `stat -f`, `tail -r` and `mktemp -t` as "macOS
muscle memory". A bash started by launchd still finds the BSD tools, so one
script would behave differently depending on what launched it.

This is the industry default too. Homebrew installs GNU tools under g-prefixed
names and makes the plain names opt-in, and `brew doctor` flags GNU coreutils on
PATH. Projects that need GNU behaviour ask for it by name (Kubernetes looks for
`gsed` and `gdate`) or scope it to the project's environment (Nix's stdenv). So
on macOS GNU's tools are `gstat`, `gsed`, `gdate`, `gawk` and `ggrep`, commands
macOS lacks (`tac`, `shuf`, `nproc`) keep their names, and a project that needs
GNU first says so in its own `mise.toml`. A newer version of the same program
may come first (bash 5, git, jq, python), as may a drop-in written to match:
macOS's `timeout` was written compatible with GNU's, so GNU's ahead of it changes
nothing. `fleet verify` checks that `ls`, `cat`, `top`, `stat`, `sed`, `date`,
`grep` and `awk` are found in the OS's own directories. Where the OS points them
is its own choice: Ubuntu 26.04's `/usr/bin/ls` links to uutils, the Rust
coreutils, under `/usr/lib/cargo/bin/coreutils`.

### `pnpm setup` installs a second pnpm

`pnpm add -g` needs pnpm's global bin directory on PATH and, without it, points
at `pnpm setup`. That command is the last step of pnpm's own standalone
installer ([pnpm setup](https://pnpm.io/cli/setup)): it creates `PNPM_HOME`,
adds it to PATH by editing the shell's rc file, installs the running pnpm into
it as a global package, and writes `pn`, `pnpx` and `pnx` beside it. Run from
mise's pnpm it leaves a second pnpm with its own updater, plus a PATH block
outside the managed ones; on a Mac, the check then reported `pnpm`, `pn`,
`pnpx` and `pnx` resolving to `~/Library/pnpm/bin`. The fleet therefore sets
`PNPM_HOME` to pnpm's default home and appends its bin directory to PATH, so
`pnpm add -g` works without `pnpm setup`, and the packages a user adds live
outside everything a push or a bootstrap rewrites.

### An Ubuntu release upgrade leaves the old release's sources and builds behind

`do-release-upgrade` disables third-party sources (`*.list.disabled`), and every
package installed from them, or from a PPA built for the old release, then stays
at its old version with nothing to update it. On one host that was git from the
24.04 git-core PPA, Ghostty from a community 24.04 deb, the 24.04 driver package
`nvidia-driver-550`, and VS Code and the NVIDIA toolkit, whose sources the
upgrade disabled. Three more kinds stay behind quietly:

- An old release's security update can sort above the new release's build:
  `containernetworking-plugins` `1.1.1+ds1-3ubuntu0.24.04.3` outranks 26.04's
  `1.1.1+ds1-3build2`, so apt keeps the 24.04 build.
- A transitional metapackage can be all that keeps the new release's own
  installed: `linux-generic-hwe-24.04` held `linux-generic-hwe-26.04`, which was
  marked automatic. `sudo apt-mark manual` on the new release's kernel line
  makes it what a fresh install has; the fleet names no kernel line, because
  the name carries the release.
- Removed packages leave their config files (`rc` in `dpkg -l`). Purging an old
  NVIDIA branch's runs its `postrm`, which deletes the `nvidia-persistenced`
  user the current branch's daemon runs as; on one host the running daemon kept
  the user from being deleted, so check `getent passwd nvidia-persistenced`
  after such a purge.

These checks find them after an upgrade:

```sh
grep -lE 'noble|jammy' /etc/apt/sources.list.d/*; ls /etc/apt/sources.list.d/ | grep -E '\.(disabled|distUpgrade)$'
apt list '?obsolete'; dpkg-query -W -f='${db:Status-Abbrev}\t${Package}\t${Version}\n' | awk -F'\t' '$1 ~ /^ii/ && $3 ~ /24\.04|noble|ppa/'
dpkg -l | awk '/^rc/ {print $2}'; apt-mark showauto 'linux-generic*'
```

The fleet declares its vendor sources itself (`mise-*.sources`), so a release
upgrade's disabled copies of them are removed rather than re-enabled.

### mise upgrades only what the fleet declares

`mise bootstrap --upgrade` upgrades declared packages; the rest of an Ubuntu
host's updates are its own, and unattended-upgrades installs only the security
pocket by default. The rest is the operator's: apt's full upgrade within the
release, keeping config files the host changed. It honours Ubuntu's phased
updates, as the Software Updater does: a regular update reaches a host once its
staged rollout includes that host, so `apt list --upgradable` also lists updates
deferred on purpose (on one host all 32 listed were phased, fwupd at 10%).
macOS's own updates stay with Software Update.

### Apps come from their vendor's own Linux channel

Obsidian's download page lists an AppImage, a `.deb` and a snap as its own
builds, and the Flatpak as "Community maintained"; only the snap updates itself,
so Obsidian comes from its snap. Podman Desktop's own channel is Flathub, and
VS Code's is Microsoft's apt repository.

### GPU hosts take the driver Ubuntu recommends

Ubuntu's installer and its Additional Drivers pick a GPU's driver with
`ubuntu-drivers`: it names the NVIDIA branch it recommends for the card, and
`ubuntu-drivers install` installs that branch with the kernel modules Ubuntu
prebuilds and signs for the host's kernel (`linux-modules-nvidia-<branch>-<flavour>`),
so no module is compiled on the host: `modinfo nvidia` names
`kernel/nvidia-620-open/nvidia.ko`, signed by Canonical. NVIDIA's own repository
leaves the module to be compiled at install and after every kernel update, and
a failed compile is the usual way a GPU goes missing after a reboot.

The branch is Ubuntu's choice, so the fleet names none. It once declared the 615
branch by name. On 16 November 2026 Ubuntu made each 615 package a transitional
package depending on 620 ("Transition the 615 driver packages to 620",
LP: #2174661, in `nvidia-driver-615-open`'s changelog), and the next full
upgrade loaded 620 while the declaration, this file and `fleet verify` still
read 615 and the check passed. A run now installs what `ubuntu-drivers list
--recommended` names, asking for sudo only when something is missing, and,
on a host with the nvidia layer, `fleet verify` fails when the recommended
driver is missing or another version of the module is loaded, which a reboot
after a branch change resolves.

### A declared group that does not exist fails mise where NSS lists sss

mise 2026.12 fails `bootstrap` with `ENOENT: No such file or directory`
(`crates/mise-system/src/accounts.rs:351`, measured in 2026.12.1 and 2026.12.2)
on a `[bootstrap.groups.<name>]` or a `groups` entry of a user whose group does
not exist, when `/etc/nsswitch.conf` has `group: files systemd sss` (an Ubuntu
desktop managed with sssd). The same config plans a `create` with `group: files`
or `files systemd`, and a group that exists passes: the lookup answers "not
found" while `errno` is `ENOENT`, and mise reads that as a failure (an
inference from the symptom). The docker layer meets it, since it declares
`docker` before the package creates it. `fleet apply --machine` therefore
creates every declared group `getent group` does not find, with `groupadd`
(`--system` where declared system), before it runs mise, and a dry run reports
them. The report to mise is drafted in
[upstream/mise-missing-group-enoent.md](upstream/mise-missing-group-enoent.md);
the workaround goes when mise fixes it.

## Shells

### `ssh <host> <command>` reads only ~/.zshenv

A non-interactive ssh session sources neither `~/.zshrc` nor `~/.zprofile`, so
a probe like `command -v brew` over ssh reports healthy tools as missing unless
PATH is built in `~/.zshenv`. The fleet's `~/.zshenv` blocks put
`~/.local/bin`, `/opt/homebrew` and mise's shims on PATH for every zsh.

### A bootstrap task inherits its caller's PATH

mise runs tasks and hooks in the environment of the shell that started it plus
its tools. On a Mac's first run that shell predated the fleet's `~/.zshenv`, so
the bootstrap task ran Apple's `/usr/bin/git`, which could not find git-lfs in
`/opt/homebrew/bin`. fleet therefore builds the PATH of every mise run itself:
`~/.local/bin` first, and on macOS Homebrew's prefix next, whatever shell
started it. The task needs no zsh, which a host without the machine layer lacks.

### macOS reorders PATH for login shells

`/etc/zprofile` runs `path_helper`, which moves the system directories in front
of whatever `~/.zshenv` added, so `/usr/bin/git` would shadow the declared git
in login shells. `~/.zprofile` re-reads `~/.zshenv` to restore the order.

### Interactive load order is load-bearing

compinit, then fzf, then fzf-tab, then the prompt and tool hooks, then atuin,
then syntax highlighting. fzf binds TAB and Ctrl-R; fzf-tab must load after it
to own TAB, and atuin after it to own Ctrl-R and Up. A wrong order fails
silently: TAB stops opening the picker. Check with `bindkey '^I'` (expect
`fzf-tab-complete`) and `bindkey '^R'` (expect `atuin-search`).

### eza aliases use `--icons=auto`

A bare `--icons` writes icon glyphs into piped output too, which corrupts file
lists fed to `grep`. `--icons=auto` draws them only on a terminal.

## Terminal and prompt

### A host without Ghostty's terminfo cannot drive the terminal

Ghostty sets `TERM=xterm-ghostty` and ssh forwards it. A host without that
terminfo entry mangles prompts and wrapping, and tmux refuses to attach with
`missing or unsuitable terminal: xterm-ghostty`. Ghostty's
`shell-integration-features = ssh-terminfo` installs the entry on each host it
connects to; until a client runs that config, `TERM=xterm-256color` attaches.

### Every prompt emoji must be two cells wide without VS16

Starship sizes the status line's rule from the Unicode width table, and the terminal
draws what it draws. An emoji that needs the U+FE0F variation selector is one
cell by the table and two as drawn, so the rule overruns by a cell (🖥️ and 🌫️
did). Each host emoji must have East_Asian_Width W or F and no VS16, so
host.toml accepts an icon only when it is one code point with emoji
presentation (`\p{Emoji_Presentation}`).

### Ghostty draws the prompt's Nerd Font symbols itself

The prompt's separators and icons are Nerd Font private-use glyphs. Ghostty embeds
"Symbols Nerd Font" (`strings` on its binary shows `Symbols Nerd Font 3.4.0`), so
it draws them with any font, and no other app here is set to a Nerd Font. The
fleet therefore installs plain JetBrains Mono through each OS's own channel:
Ubuntu's `fonts-jetbrains-mono` (Ubuntu packages no Nerd Fonts) and the
`font-jetbrains-mono` cask on macOS. Declaring the Nerd Font cask everywhere made
mise create a Homebrew prefix under `/home/linuxbrew` on Linux just for a font.

### Ghostty's two themes are the only appearance the fleet sets

The system appearance is the user's; the fleet sets none, and no program's own
theme either. Ghostty switches LexLight and LexDark with the system appearance
(`theme = light:…,dark:…`), and everything else follows the terminal. Starship
has no light or dark setting
([starship#6991](https://github.com/starship/starship/issues/6991)), and an
exact color (hex or a 256-color number) bypasses the terminal's palette, so the
prompt uses only terminal color names and each theme gives them their shades,
in open shells and over ssh alike. omp's defaults (`theme.dark` titanium,
`theme.light` light) pick by the terminal's background; delta and bat, by their
documented defaults, ask the terminal for its background too. omp's grey
status-bar background has no terminal color name, so the prompt draws on the
terminal background.

## Mac desktop

### A desktop setting is declared as its change from macOS's defaults

macOS writes most desktop preferences only once they leave the default, so a
Mac's preference files hold exactly its changes: the pointer is
`mouseDriverCursorSize`, `cursorIsCustomized`, `cursorFill` and `cursorOutline`
in `com.apple.universalaccess`, and its window shortcuts are entries 244 to 247
of `AppleSymbolicHotKeys`.

### Adopting an App Store app keeps the App Store build

mise records an app already in `/Applications` as its cask without replacing
it. A Mac's WhatsApp stayed the App Store build, owned by root and updated by the
App Store. Moving it means removing that build with sudo and installing the
cask's; both are `net.whatsapp.WhatsApp` from the same developer team and
sandboxed, so the new build opens the same data container.
