# backup

restic, the nightly off-site backup of every stack's state to Cloudflare R2
(`design/decisions/0007`). Encryption happens on the host before upload, so R2
holds ciphertext only.

| Service  | Runs                                                               | Networks |
| -------- | ------------------------------------------------------------------ | -------- |
| `restic` | one-shot: restic 0.20 with `/srv` mounted read-only                | default  |
| `init`   | one-shot, profile `init`: creates `/srv/backup/dumps` for the user | none     |

| File               | Holds                                                                                                                                                                                                               |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `compose.yaml`     | the services, images pinned by digest, on a read-only root filesystem with every capability dropped but `DAC_READ_SEARCH`                                                                                           |
| `secrets.sops.env` | `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` (an R2 token scoped to the bucket, Object Read & Write), `RESTIC_PASSWORD` and `UPTIME_PING_KEY` (the heartbeat's signing key), encrypted (`design/decisions/0006`) |

The repository is `homelab-backup/ember` in the R2 bucket `homelab-backup`
(`RESTIC_REPOSITORY` in `compose.yaml`; the S3 endpoint is the account's).
`restic` has the container hostname `ember`, so every snapshot of the host is
one group for `forget`.

## What it backs up

`mise run backup` (`scripts/backup.sh`), from the repository root:

1. `pg_dump -Fc` of each PostgreSQL through its running container into
   `/srv/backup/dumps/<name>.dump` (mode 600). A new PostgreSQL is one more
   `dump <name> <container> <user> <database>` line in the script; today
   `auth.dump`, from `auth-postgresql-1`.
2. `restic backup /srv`, excluding `/srv/*/postgres`: a live data directory is
   not a consistent copy, its dump is. Everything else under `/srv` goes, so a
   new stack's state is covered with no change here.
3. `restic forget --prune` keeping 7 daily, 4 weekly and 12 monthly snapshots.
4. `restic check` on Sundays.

The first run initialises the repository. A failing restic step fails the task
at once. A failing dump keeps the previous dump and does not stop the run:
`/srv` is backed up with the last good dump, then the task exits non-zero
naming the failed dump.

A run that gets through all of that ends with a signed heartbeat,
`sh scripts/ping.sh backup`, to the Worker `uptime` (`workers/uptime`), which
emails lex when none has arrived within 26 h. A failed ping only warns; the
backup stands.

## Schedule

```sh
mise run timers
```

installs `units/homelab-backup.service` and `.timer` as systemd user units,
with `@REPO@` replaced by this checkout's path, enables lingering
(`loginctl enable-linger`) so they run with no one logged in, and enables the
timer: nightly at 02:30 with up to 30 minutes' random delay, and a missed run
catches up at the next start. Run it again from the checkout the host deploys
from (`main`) after a move. Check:

```sh
systemctl --user list-timers 'homelab-*'
journalctl --user -u homelab-backup.service
```

The service runs as the user that installed it, which needs the `docker`
group in its user manager: a user manager started before the user joined the
group (until the next login or reboot) gets `permission denied` on the Docker
socket.

## Run by hand

```sh
mise run backup
```

restic commands run through the same container with the secrets decrypted into
the process, from the repository root:

```sh
sops exec-env stacks/backup/secrets.sops.env \
  'docker compose -f stacks/backup/compose.yaml run --rm -T restic snapshots'
```

Replace `snapshots` with `ls latest --long --recursive /srv`, `check`,
`stats` or any other restic command.

## Restore a stack

A backup counts once a restore of it has come up. Restore into a scratch
directory, never over `/srv` first:

1. Restore the snapshot (`latest` or an ID from `snapshots`). The container
   needs write access to the target and the capabilities to set ownership:

   ```sh
   mkdir /tmp/restore
   sops exec-env stacks/backup/secrets.sops.env \
     'docker compose -f stacks/backup/compose.yaml run --rm -T -v /tmp/restore:/restore --cap-add CHOWN --cap-add FOWNER --cap-add DAC_OVERRIDE restic restore latest --target /restore'
   ```

   `--include /srv/<stack>` restores one stack's state alone.

2. Put the files in place: with the stack down (`mise run down <stack>`), copy
   `/tmp/restore/srv/<stack>/` to `/srv/<stack>/` with ownership kept (the
   restore keeps each file's uid), except its `postgres` directory.
3. A PostgreSQL comes back from its dump. Start only its service, so no
   application migrates and bootstraps an empty database first: `init` creates
   an empty `/srv/<stack>/postgres` and PostgreSQL initialises it. Load the
   dump, then bring the whole stack up:

   ```sh
   sops exec-env stacks/<stack>/secrets.sops.env \
     'docker compose -f stacks/<stack>/compose.yaml up -d --wait postgresql'
   docker exec -i <container> pg_restore -U <user> -d <database> --clean --if-exists --no-owner \
     < /tmp/restore/srv/backup/dumps/<name>.dump
   mise run up <stack>
   ```

   For authentik that is `auth-postgresql-1`, user and database `authentik`.

4. Prove it: sign in, or compare a table's row count with the dump's
   (`authentik_core_user` for authentik).
5. Remove `/tmp/restore`. Its contents are root-owned, so
   `docker run --rm -v /tmp/restore:/r busybox rm -rf /r/srv` first.

To prove a dump without touching a stack, load it into a throwaway
`postgres:16-alpine` (the digest `stacks/auth/compose.yaml` pins) on
`--network none`, and count rows in it and in the live database.

## The restic password

`RESTIC_PASSWORD` encrypts the repository, and without it the repository is
unreadable. It is in `secrets.sops.env`, which the host key and the break-glass
key open, and in lex's password manager. Losing the host loses the host key
only: the break-glass key opens the file, so the password and the R2 token come
back with git.

The R2 token is scoped to the bucket (Object Read & Write). To rotate it,
create a new token, `sops edit stacks/backup/secrets.sops.env`, and revoke the
old one.
