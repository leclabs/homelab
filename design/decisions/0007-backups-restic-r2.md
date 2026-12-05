# 0007. Stateful stacks are backed up nightly to Cloudflare R2 with restic

Decided 2026-12-04.

- `stacks/backup`: restic, a one-shot container, repository in the R2 bucket
  `homelab-backups`, encrypted on the host before upload.
- `mise run backup`: `pg_dump -Fc` of each PostgreSQL into
  `/srv/backup/dumps/`, then a restic backup of `/srv` without the live
  `*/postgres` directories; retention 7 daily, 4 weekly, 12 monthly; `restic
  check` on Sundays.
- A nightly systemd user timer runs it; lingering lets it run with no one
  logged in.
- The restic password is kept in lex's password manager too.
- A backup counts once a restore of it has come up.

Why: authentik's database is the one state every app's sign-in depends on,
and losing it means every user enrols again and every app gets a new client.
Off-site survives what a second disk, a local object store or another host in
the building does not; R2 costs nothing at this size (10 GB free).

Sources: [restic](https://restic.readthedocs.io/), [R2 pricing](https://developers.cloudflare.com/r2/pricing/).
