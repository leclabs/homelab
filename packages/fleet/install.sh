#!/bin/sh
# Installs fleet on this host: mise if it is absent, fleet through mise, then
# `fleet init`.
#
#   curl -fsSL <url>/install.sh | sh -s -- [fleet init flags]
#
# Everything after `--` goes to `fleet init` (--icon, --wallpaper, --layers).
# FLEET_VERSION pins a version; fleet follows `latest` otherwise. fleet is
# exempt from mise's 24h hold on new npm versions (`minimum_release_age`), so a
# release reaches a host as soon as it is published; every other tool keeps the
# hold.
# FLEET_SOURCE=<path to a packed tarball> installs that tarball instead of the
# package from npm, to test a build before it is published.
set -eu

die() {
  echo "install.sh: $*" >&2
  exit 1
}

command -v curl >/dev/null 2>&1 || die "curl is required"

bin="$HOME/.local/bin"
if command -v mise >/dev/null 2>&1; then
  mise="$(command -v mise)"
elif [ -x "$bin/mise" ]; then
  mise="$bin/mise"
else
  curl -fsSL https://mise.run | sh
  mise="$bin/mise"
fi
[ -x "$mise" ] || die "mise did not install"
# mise's own hooks (npm's reshim) call `mise` by name.
PATH="$(dirname "$mise"):$PATH"
export PATH

if [ -n "${FLEET_SOURCE:-}" ]; then
  [ -f "$FLEET_SOURCE" ] || die "FLEET_SOURCE is not a file: $FLEET_SOURCE"
  case "$FLEET_SOURCE" in
    /*) ;;
    *) FLEET_SOURCE="$PWD/$FLEET_SOURCE" ;;
  esac
  prefix="$HOME/.local/share/fleet/source"
  "$mise" install node@lts
  "$mise" exec node@lts -- npm install --global --prefix "$prefix" "$FLEET_SOURCE"
  mkdir -p "$bin"
  cat >"$bin/fleet" <<EOF
#!/bin/sh
exec "$mise" exec node@lts -- "$prefix/bin/fleet" "\$@"
EOF
  chmod +x "$bin/fleet"
  run_fleet() { "$bin/fleet" "$@"; }
else
  # mise's npm backend refuses a package its reputation check flags (few
  # weekly downloads, a name like a popular package, or a newly registered
  # name) unless the tool entry sets `allow_low_downloads`. The options are
  # stored on the tool's entry in the global config, so `mise upgrade` (fleet
  # update) keeps them.
  #
  # mise hides each new npm version for 24h (`minimum_release_age`). fleet is
  # leclabs' own package, so it is exempt: `minimum_release_age_excludes` lists
  # it, in config.toml for `fleet update` and in the environment of the
  # `mise use` below, which resolves `latest`. Every other tool keeps the hold.
  #
  # fleet is a node program, and mise's npm backend installs node for its own
  # use only, so the entry's `node` gives the package its own node. A node the
  # user declares globally stays as it is.
  #
  # The entry goes to config.toml by path: `mise use --global` writes to
  # config.local.toml when that file exists and config.toml does not, and
  # config.local.toml is the user's own (it holds secrets).
  config="$HOME/.config/mise/config.toml"
  exclude="npm:@leclabs/fleet"
  # `mise settings add` writes to config.local.toml when that file exists and
  # config.toml does not, so MISE_GLOBAL_CONFIG_FILE names the target. It
  # appends without checking, so the entry is added once.
  grep -qs "^minimum_release_age_excludes.*$exclude" "$config" ||
    MISE_GLOBAL_CONFIG_FILE="$config" "$mise" settings add minimum_release_age_excludes "$exclude"
  MISE_MINIMUM_RELEASE_AGE_EXCLUDES="$exclude" "$mise" use --path "$config" "${exclude}[allow_low_downloads=true,node=lts]@${FLEET_VERSION:-latest}"
  run_fleet() { "$mise" exec -- fleet "$@"; }
fi

# Piped from curl, stdin is this script: ask the questions on the terminal.
if [ ! -t 0 ] && ( exec </dev/tty ) 2>/dev/null; then
  run_fleet init "$@" </dev/tty
else
  run_fleet init "$@"
fi

cat <<EOF

fleet is installed. Next:
  fleet apply                  the user layer (no root)
  fleet apply --machine        the machine layer (packages, system files); it asks sudo
If your shell does not find fleet yet, add mise's shims to its PATH:
  export PATH="\$HOME/.local/share/mise/shims:\$HOME/.local/bin:\$PATH"
EOF
