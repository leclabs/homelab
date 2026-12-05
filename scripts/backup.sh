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
# is custom-format and lands as <name>.dump; a failed dump leaves the previous
# one in place.
dump() {
  name=$1 container=$2 user=$3 database=$4
  docker exec "$container" pg_dump -Fc -U "$user" "$database" >"$dumps/$name.dump.new"
  mv "$dumps/$name.dump.new" "$dumps/$name.dump"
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

# Monitoring hook (LEX-55): the backup has succeeded here; report it from this
# point.
