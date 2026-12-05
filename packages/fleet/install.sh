#!/bin/sh
# Installs fleet on this host: mise if it is absent, fleet through mise, then
# `fleet init`.
#
#   curl -fsSL <url>/install.sh | sh -s -- [fleet init flags]
#
# Everything after `--` goes to `fleet init` (--icon, --wallpaper, --layers).
# FLEET_VERSION pins a version; fleet follows `latest` otherwise. A release
# reaches a host a day after it is published, on purpose: mise hides each
# version for 24h (`minimum_release_age`), so a bad release can be pulled
# before any host takes it.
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
  # update) keeps them. The 24h `minimum_release_age` is left as mise has it.
  #
  # fleet is a node program, and mise's npm backend installs node for its own
  # use only, so the entry's `node` gives the package its own node. A node the
  # user declares globally stays as it is.
  #
  # The entry goes to config.toml by path: `mise use --global` writes to
  # config.local.toml when that file exists and config.toml does not, and
  # config.local.toml is the user's own (it holds secrets).
  "$mise" use --path "$HOME/.config/mise/config.toml" "npm:@leclabs/fleet[allow_low_downloads=true,node=lts]@${FLEET_VERSION:-latest}"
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
