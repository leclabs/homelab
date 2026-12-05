#!/bin/sh
# The nightly backup (design/decisions/0007), run from the repo root on the
# stack host by `mise run backup`: dump each PostgreSQL into /srv/backup/dumps,
# back up /srv without the live PostgreSQL data directories, apply the
# retention, and check the repository on Sundays. The first run initialises
# the repository.
set -eu

secrets=stacks/backup/secrets.sops.env
compose=stacks/backup/compose.yaml
dumps=/srv/backup/dumps

# Decrypt once into this process's environment (design/decisions/0006) and run
# again inside it.
if [ -z "${RESTIC_PASSWORD:-}" ]; then
  exec sops exec-env "$secrets" 'sh scripts/backup.sh'
fi

restic() {
  docker compose -f "$compose" run --rm -T restic "$@"
}

# One line per PostgreSQL: dump <name> <container> <user> <database>. The dump
# is custom-format and lands as <name>.dump. A failed dump keeps the previous
# one, is named in `failed` and fails the run at its end, after the backup of
# /srv with the last good dump.
failed=
dump() {
  name=$1 container=$2 user=$3 database=$4
  if docker exec "$container" pg_dump -Fc -U "$user" "$database" >"$dumps/$name.dump.new"; then
    mv "$dumps/$name.dump.new" "$dumps/$name.dump"
  else
    rm -f "$dumps/$name.dump.new"
    failed="$failed $name"
  fi
}

DUMPS_OWNER="$(id -u):$(id -g)" docker compose -f "$compose" run --rm -T init
umask 077
dump auth auth-postgresql-1 authentik authentik

# Exit code 10 is a repository that does not exist; any other failure stops.
status=0
restic cat config >/dev/null || status=$?
case $status in
  0) ;;
  10) restic init ;;
  *) exit "$status" ;;
esac

restic backup /srv --exclude '/srv/*/postgres'
restic forget --keep-daily 7 --keep-weekly 4 --keep-monthly 12 --prune
if [ "$(date +%u)" = 7 ]; then
  restic check
fi

if [ -n "$failed" ]; then
  echo "error: pg_dump failed for:$failed; /srv was backed up with the previous dump" >&2
  exit 1
fi

# Heartbeat to the Worker `uptime` (design/decisions/0012): the backup has
# succeeded here. A failed ping only warns; the Worker alerts when no heartbeat
# arrives within 26 h.
sh scripts/ping.sh backup || echo "warning: the heartbeat ping failed" >&2
