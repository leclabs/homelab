#!/bin/sh
# Installs units/*.service and units/*.timer as systemd user units and enables
# their timers, from the repo root on the stack host (`mise run timers`). Each
# unit's @REPO@ becomes this checkout's path. Lingering lets the timers run
# with no one logged in.
set -eu

repo="$(pwd)"
dest="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"

if [ "$(loginctl show-user "$(id -un)" --property=Linger --value)" != yes ]; then
  loginctl enable-linger "$(id -un)"
fi

mkdir -p "$dest"
for unit in units/*.service units/*.timer; do
  sed "s|@REPO@|$repo|g" "$unit" >"$dest/$(basename "$unit")"
done
systemctl --user daemon-reload
for timer in units/*.timer; do
  systemctl --user enable --now "$(basename "$timer")"
done
systemctl --user list-timers 'homelab-*'
