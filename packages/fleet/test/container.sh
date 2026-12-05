#!/bin/sh
# Installs and applies fleet in a fresh ubuntu:26.04 container, the way a new
# host meets it. Needs podman and the network.
#
#   test/container.sh              the user layer, as a user with no sudo, and the
#                                  machine layer planned
#   test/container.sh --systemd    the same in a container that boots systemd, so
#                                  the self-update timer is installed too; then
#                                  the machine layer as root without docker, and
#                                  `fleet verify` passes until a declared tool is
#                                  removed
#   test/container.sh --machine    the machine layer with docker, as a user with
#                                  sudo, on a host whose NSS resolves groups through
#                                  systemd and sss (`group: files systemd sss`, as on
#                                  a managed desktop) with no `docker` group yet:
#                                  `fleet apply --machine` asks sudo itself and
#                                  creates the group mise would fail on; then the
#                                  user layer, and `fleet verify` passes until a
#                                  declared tool is removed
#
# Both user-layer runs start with a git config of the user's own in the way, and
# check it is replaced and saved. PODMAN overrides the podman command.
set -eu

mode="${1:-plain}"
podman="${PODMAN:-podman}"
here="$(cd "$(dirname "$0")/.." && pwd)"
work="$(mktemp -d)"
# The container user is not the owner of this directory, so it must be readable.
chmod 755 "$work"
name="fleet-container-$$"
cleanup() {
  $podman rm -f "$name" >/dev/null 2>&1 || true
  $podman volume rm -f "$name-docker" >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT

(cd "$here" && pnpm pack --pack-destination "$work" >/dev/null)
mv "$work"/leclabs-fleet-*.tgz "$work/fleet.tgz"
cp "$here/install.sh" "$work/install.sh"

# The root phase: what a minimal image lacks and the install needs. The user
# has sudo only in the machine run.
cat >"$work/root.sh" <<'EOF'
set -eu
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
packages="curl git ca-certificates libatomic1"
[ "${1:-}" = sudo ] && packages="$packages sudo"
# shellcheck disable=SC2086
apt-get install -y -qq --no-install-recommends $packages >/dev/null
if [ "${1:-}" = sudo ]; then
  echo 'ubuntu ALL=(ALL) NOPASSWD:ALL' >/etc/sudoers.d/ubuntu
elif command -v sudo >/dev/null 2>&1; then
  echo "sudo is installed" >&2
  exit 1
fi
EOF

# What the user phases share: the environment, and a failure helper.
cat >"$work/common.sh" <<'EOF'
set -eu
export HOME=/home/ubuntu
if [ -d /run/user/1000 ]; then
  export XDG_RUNTIME_DIR=/run/user/1000
  export DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/1000/bus
fi
cd "$HOME"
fail() {
  echo "FAILED: $*" >&2
  exit 1
}
EOF

# The user layer: no root, no sudo, no password.
cat >"$work/user.sh" <<'EOF'
. /src/common.sh
FLEET_SOURCE=/src/fleet.tgz sh /src/install.sh --icon 🔥 --layers docker
export PATH="$HOME/.local/bin:$HOME/.local/share/mise/shims:$PATH"

# A git config of the user's own is in the way of the baseline's.
mkdir -p "$HOME/.config/git"
printf '[user]\n\tname = Ada\n' >"$HOME/.config/git/config"

fleet apply
fleet apply

[ -L "$HOME/.config/git/config" ] || fail "git config is not linked"
[ -L "$HOME/.config/ghostty/config.ghostty" ] || fail "ghostty config is not linked"
[ -f "$HOME/.zshrc" ] || fail ".zshrc is missing"
grep -q 'printf "%s %s" "🔥"' "$HOME/.config/starship.toml" || fail "icon not in the prompt config"
[ -d "$HOME/.local/share/zsh/plugins/fzf-tab" ] || fail "zsh plugins are missing"

# The original is saved, and restorable.
backup="$(find "$HOME/.local/share/fleet/backups" -path '*/.config/git/config' -type f | head -n 1)"
[ -n "$backup" ] || fail "the replaced git config was not saved"
grep -q 'name = Ada' "$backup" || fail "the saved git config is not the original"
rm "$HOME/.config/git/config"
cp -a "$backup" "$HOME/.config/git/config"
grep -q 'name = Ada' "$HOME/.config/git/config" || fail "the original did not restore"

if [ -n "${XDG_RUNTIME_DIR:-}" ]; then
  unit="$HOME/.config/systemd/user"
  [ -f "$unit/dev.mise.fleet-update.service" ] || fail "timer service unit is missing"
  [ -f "$unit/dev.mise.fleet-update-daily.timer" ] || fail "timer unit is missing"
  grep -q 'fleet update && fleet apply --upgrade' "$unit/dev.mise.fleet-update.service" || fail "the timer does not upgrade"
  systemctl --user list-timers | grep -q fleet-update-daily || fail "timer is not scheduled"
fi

# The machine layer, planned: it lists the docker layer's packages.
MISE_SYSTEM_PACKAGES_MANAGERS=apt,snap mise bootstrap plan --unprivileged >/tmp/plan.txt
grep -q 'package:apt:docker-ce ' /tmp/plan.txt || fail "the plan lacks docker-ce"
grep -q 'package:apt:docker-compose-plugin' /tmp/plan.txt || fail "the plan lacks the compose plugin"

# A dry run writes nothing under the mise config.
before="$(find "$HOME/.config/mise" | sort | xargs ls -ld --time-style=+%s)"
fleet apply --dry-run >/dev/null
after="$(find "$HOME/.config/mise" | sort | xargs ls -ld --time-style=+%s)"
[ "$before" = "$after" ] || fail "a dry run changed ~/.config/mise"
echo "container test passed"
EOF

# The machine layer as root, without docker, so the systemd container holds the
# whole baseline.
cat >"$work/machine-root.sh" <<'EOF'
set -eu
export HOME=/home/ubuntu
node="$(ls "$HOME"/.local/share/mise/installs/node/*/bin/node | head -n 1)"
fleet="$(ls "$HOME"/.local/share/fleet/source/lib/node_modules/@leclabs/fleet/dist/fleet.js)"
cd "$HOME"
# The docker layer is left out: dockerd starts only in the --machine container,
# which is privileged and has its own /var/lib/docker volume.
runuser -u ubuntu -- "$node" "$fleet" config set layers
SUDO_USER=ubuntu "$node" "$fleet" apply --machine
# The user layer again: it links bat and fd, and installs the flatpak apps,
# once the machine layer has installed their programs.
runuser -u ubuntu -- "$node" "$fleet" apply
EOF

# The acceptance check, as the user, once both layers are applied.
cat >"$work/verify.sh" <<'EOF'
. /src/common.sh
export PATH="$HOME/.local/bin:$HOME/.local/share/mise/shims:$PATH"

fleet verify || fail "fleet verify fails on a host with both layers applied"
fleet verify --json | grep -q '"ok": true' || fail "fleet verify --json does not say ok"

# A declared tool removed: verify fails and names it.
mise uninstall --all yq >/dev/null
if fleet verify >/tmp/verify.txt; then
  cat /tmp/verify.txt
  fail "fleet verify passes without yq"
fi
cat /tmp/verify.txt
grep -q 'yq' /tmp/verify.txt || fail "fleet verify does not name yq"
echo "container test passed"
EOF

# The machine layer with docker, as a user with sudo.
cat >"$work/machine.sh" <<'EOF'
. /src/common.sh
FLEET_SOURCE=/src/fleet.tgz sh /src/install.sh --icon 🔥 --layers docker
export PATH="$HOME/.local/bin:$HOME/.local/share/mise/shims:$PATH"

# A host like a managed desktop: groups resolve through systemd and sss, and
# docker's group does not exist until the package creates it.
grep -qx 'group:          files systemd sss' /etc/nsswitch.conf || fail "nsswitch.conf has no systemd and sss group sources"
getent group docker >/dev/null && fail "the docker group exists before the machine layer"

fleet apply --machine

getent group docker >/dev/null || fail "the docker group does not exist"
dpkg -s docker-ce >/dev/null 2>&1 || fail "docker-ce is not installed"
id -nG ubuntu | tr ' ' '\n' | grep -qx docker || fail "ubuntu is not in the docker group"
grep -q '"log-driver": "local"' /etc/docker/daemon.json || fail "daemon.json does not set the local log driver"

# The user layer again: it links bat and fd, and installs the flatpak apps, once
# the machine layer has installed their programs.
fleet apply
EOF

run_user() {
  $podman exec -u ubuntu "$name" sh "/src/$1"
}

case "$mode" in
  plain)
    $podman run --rm --name "$name" -v "$work:/src:ro" docker.io/library/ubuntu:26.04 sh -c \
      'sh /src/root.sh && runuser -u ubuntu -- sh /src/user.sh'
    ;;
  --systemd | --machine)
    cat >"$work/Containerfile" <<'EOF'
FROM docker.io/library/ubuntu:26.04
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update -qq && apt-get install -y -qq --no-install-recommends systemd systemd-sysv dbus dbus-user-session libpam-systemd >/dev/null
STOPSIGNAL SIGRTMIN+3
CMD ["/sbin/init"]
EOF
    image="fleet-container-systemd"
    if [ "$mode" = --machine ]; then
      # A managed desktop's NSS: groups come from files, then systemd
      # (libnss-systemd), then sssd (libnss-sss, with no sssd running). mise
      # 2026.12 fails `bootstrap` with ENOENT on a declared group that does not
      # exist while `group:` lists sss (systemd alone is not enough); see
      # upstream/mise-missing-group-enoent.md.
      cat >>"$work/Containerfile" <<'NSS'
RUN apt-get install -y -qq --no-install-recommends libnss-systemd libnss-sss >/dev/null \
 && sed -i 's/^group:.*/group:          files systemd sss/' /etc/nsswitch.conf \
 && grep -qx 'group:          files systemd sss' /etc/nsswitch.conf
NSS
      image="fleet-container-machine"
    fi
    $podman build -q -t "$image" "$work" >/dev/null
    # dockerd must start for `fleet apply --machine` to finish: the machine
    # container is privileged, with its own volume under /var/lib/docker, which
    # overlayfs cannot sit on top of the container's own overlay.
    extra=""
    [ "$mode" = --machine ] && extra="--privileged -v $name-docker:/var/lib/docker"
    # shellcheck disable=SC2086
    $podman run -d --name "$name" --systemd=always $extra -v "$work:/src:ro" "$image" >/dev/null
    $podman exec "$name" systemctl is-system-running --wait >/dev/null || true
    if [ "$mode" = --machine ]; then
      $podman exec "$name" sh /src/root.sh sudo
    else
      $podman exec "$name" sh /src/root.sh
    fi
    $podman exec "$name" loginctl enable-linger ubuntu
    $podman exec "$name" sh -c 'while [ ! -S /run/user/1000/bus ]; do sleep 1; done'
    if [ "$mode" = --machine ]; then
      run_user machine.sh
      run_user verify.sh
    else
      run_user user.sh
      $podman exec "$name" sh /src/machine-root.sh
      run_user verify.sh
    fi
    ;;
  *)
    echo "usage: test/container.sh [--systemd | --machine]" >&2
    exit 2
    ;;
esac
