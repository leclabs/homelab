# auth

authentik, the identity provider for every leclabs app
(`design/decisions/0003`), at `oidc.leclabs.ai` once `edge` routes it. Until
then the stack is reachable only on the Docker network `edge`, as
`http://server:9000`.

| Service      | Runs                                       | Networks       |
| ------------ | ------------------------------------------ | -------------- |
| `server`     | authentik `server`: UI, API, OIDC provider | `edge`, `auth` |
| `worker`     | authentik `worker`: background tasks       | `auth`         |
| `postgresql` | PostgreSQL 16, authentik's database        | `auth`         |
| `init`       | one-shot: creates and owns `/srv/auth`     | none           |

| File               | Holds                                                                                               |
| ------------------ | --------------------------------------------------------------------------------------------------- |
| `compose.yaml`     | the services, images pinned by digest, on a read-only root filesystem with every capability dropped |
| `secrets.sops.env` | `AUTHENTIK_SECRET_KEY` and `AUTHENTIK_POSTGRESQL__PASSWORD`, encrypted (`design/decisions/0006`)    |

`auth` is `internal: true`: PostgreSQL and the worker have no route out and no
route in, and only `server` is on `edge`. No container publishes a host port,
and the worker has no Docker socket: there are no outposts, an app without
OIDC sits behind Cloudflare Access. Redis is not needed, and with no SMTP an
invitation is shared as its link.

`AUTHENTIK_LISTEN__TRUSTED_PROXY_CIDRS` is the subnet of `edge`
(`172.18.0.0/16`), so `server` takes client IPs from cloudflared's headers. If
`edge` is ever recreated with another subnet, change it to the output of:

```sh
docker network inspect edge --format '{{(index .IPAM.Config 0).Subnet}}'
```

## State

Everything authentik persists is under `/srv/auth/`, which restic backs up with
the rest of `/srv` (`design/decisions/0007`):

| Path                 | Holds                                                  | Owner |
| -------------------- | ------------------------------------------------------ | ----- |
| `/srv/auth/postgres` | PostgreSQL's data directory (backed up as a `pg_dump`) | 70    |
| `/srv/auth/media`    | authentik's uploaded media, mounted at `/data/media`   | 1000  |

`init` creates both and sets the owners, so a new host needs no manual setup.
Certificates, keys and flows live in the database.

## Deploy

From the repository root on the stack host:

```sh
mise run up auth
```

`up` decrypts `secrets.sops.env` into the process environment, from which
Compose passes both values to the containers; nothing is written to disk in
plaintext. The server applies database migrations on start, so the first start
takes about a minute before `server` and `worker` report healthy.

PostgreSQL takes its password from `AUTHENTIK_POSTGRESQL__PASSWORD` only when
it first initialises `/srv/auth/postgres`. Changing the secret afterwards means
changing the role's password in PostgreSQL as well.

## Check

From a throwaway container on `edge`, `server` answers and `postgresql` is out
of reach:

```sh
docker run --rm --network edge curlimages/curl:8.23.0@sha256:3fb7e13e5d179a845c97d78204f3f1064d1907037f26a3ebf91710571151fd93 \
  -si http://server:9000/-/health/ready/
```

`docker compose ps` in `stacks/auth/` shows each service's health.

## Run a one-off `ak` command

`ak` is authentik's management command; `exec` runs it inside the running
`server`, which already holds the environment:

```sh
cd stacks/auth
docker compose exec server ak <command>
```

`docker compose exec server ak --help` lists the commands, among them
`create_recovery_key`, `changepassword` and `apply_blueprint`.
