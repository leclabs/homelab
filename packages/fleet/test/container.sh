#!/bin/sh
# Installs and applies fleet in a fresh ubuntu:26.04 container, as a user with no
# sudo, the way a new host meets it. Needs podman and the network.
#
#   test/container.sh              the user layer and the machine plan
#   test/container.sh --systemd    the same in a container that boots systemd, so
#                                  the self-update timer is installed too
#
# PODMAN overrides the podman command (a prefix such as a wrapper is allowed).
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
  rm -rf "$work"
}
trap cleanup EXIT

(cd "$here" && pnpm pack --pack-destination "$work" >/dev/null)
mv "$work"/leclabs-fleet-*.tgz "$work/fleet.tgz"
cp "$here/install.sh" "$work/install.sh"

# The root phase: what a minimal image lacks and the install needs.
cat >"$work/root.sh" <<'EOF'
set -eu
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq --no-install-recommends curl git ca-certificates libatomic1 >/dev/null
if command -v sudo >/dev/null 2>&1; then
  echo "sudo is installed" >&2
  exit 1
fi
EOF

# The user phase: no root, no sudo, no password.
cat >"$work/user.sh" <<'EOF'
set -eu
export HOME=/home/ubuntu
if [ -d /run/user/1000 ]; then
  export XDG_RUNTIME_DIR=/run/user/1000
  export DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/1000/bus
fi
cd "$HOME"
FLEET_SOURCE=/src/fleet.tgz sh /src/install.sh --icon 🔥 --layers docker
export PATH="$HOME/.local/bin:$HOME/.local/share/mise/shims:$PATH"

fleet apply
fleet apply

check() { [ "$1" "$2" ] || { echo "FAILED: $3" >&2; exit 1; }; }
check -L "$HOME/.config/git/config" "git config is not linked"
check -L "$HOME/.config/ghostty/config.ghostty" "ghostty config is not linked"
check -f "$HOME/.zshrc" ".zshrc is missing"
grep -q 'printf "%s %s" "🔥"' "$HOME/.config/starship.toml" || { echo "FAILED: icon not in the prompt config" >&2; exit 1; }
check -d "$HOME/.local/share/zsh/plugins/fzf-tab" "zsh plugins are missing"
if [ -n "${XDG_RUNTIME_DIR:-}" ]; then
  check -f "$HOME/.config/systemd/user/dev.mise.fleet-update.service" "timer service unit is missing"
  check -f "$HOME/.config/systemd/user/dev.mise.fleet-update-daily.timer" "timer unit is missing"
  systemctl --user list-timers | grep -q fleet-update-daily || { echo "FAILED: timer is not scheduled" >&2; exit 1; }
fi

# The machine layer, planned: it lists the docker layer's packages.
MISE_SYSTEM_PACKAGES_MANAGERS=apt,snap mise bootstrap plan --unprivileged >/tmp/plan.txt
grep -q 'package:apt:docker-ce ' /tmp/plan.txt || { echo "FAILED: the plan lacks docker-ce" >&2; exit 1; }
grep -q 'package:apt:docker-compose-plugin' /tmp/plan.txt || { echo "FAILED: the plan lacks the compose plugin" >&2; exit 1; }
echo "container test passed"
EOF

if [ "$mode" = "--systemd" ]; then
  cat >"$work/Containerfile" <<'EOF'
FROM docker.io/library/ubuntu:26.04
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update -qq && apt-get install -y -qq --no-install-recommends systemd systemd-sysv dbus dbus-user-session libpam-systemd >/dev/null
STOPSIGNAL SIGRTMIN+3
CMD ["/sbin/init"]
EOF
  $podman build -q -t fleet-container-systemd "$work" >/dev/null
  $podman run -d --name "$name" --systemd=always -v "$work:/src:ro" fleet-container-systemd >/dev/null
  $podman exec "$name" systemctl is-system-running --wait >/dev/null || true
  $podman exec "$name" sh /src/root.sh
  $podman exec "$name" loginctl enable-linger ubuntu
  $podman exec "$name" sh -c 'while [ ! -S /run/user/1000/bus ]; do sleep 1; done'
  $podman exec -u ubuntu "$name" sh /src/user.sh
else
  $podman run --rm --name "$name" -v "$work:/src:ro" docker.io/library/ubuntu:26.04 sh -c \
    'sh /src/root.sh && runuser -u ubuntu -- sh /src/user.sh'
fi
