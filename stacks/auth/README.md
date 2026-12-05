# auth

authentik, the identity provider for every leclabs app
(`design/decisions/0003`), public at `https://oidc.leclabs.ai` through `edge`
and on the Docker network `edge` as `http://server:9000`.

| Service      | Runs                                       | Networks       |
| ------------ | ------------------------------------------ | -------------- |
| `server`     | authentik `server`: UI, API, OIDC provider | `edge`, `auth` |
| `worker`     | authentik `worker`: background tasks       | `auth`         |
| `postgresql` | PostgreSQL 16, authentik's database        | `auth`         |
| `init`       | one-shot: creates and owns `/srv/auth`     | none           |

| File               | Holds                                                                                                                  |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| `compose.yaml`     | the services, images pinned by digest, on a read-only root filesystem with every capability dropped                    |
| `blueprints/`      | the instance's configuration as authentik blueprints, mounted read-only at `/blueprints/custom`                        |
| `secrets.sops.env` | `AUTHENTIK_SECRET_KEY`, `AUTHENTIK_POSTGRESQL__PASSWORD` and each client's secret, encrypted (`design/decisions/0006`) |

`auth` is `internal: true`: PostgreSQL and the worker have no route out and no
route in, and only `server` is on `edge`. No container publishes a host port,
and the worker has no Docker socket: there are no outposts, an app without
OIDC sits behind Cloudflare Access. Redis is not needed, and with no SMTP an
invitation is shared as its link.

`AUTHENTIK_LISTEN__TRUSTED_PROXY_CIDRS` is cloudflared's address on `edge`
(`10.203.0.2/32`, fixed by `stacks/edge` on the subnet `mise run up` creates), so
`server` takes client IPs from cloudflared's headers and from no other peer.

## Configuration

The instance's configuration is blueprints in `blueprints/`, which the worker
applies on start and whenever a file changes; its default blueprints
(`Default - Authentication flow` and the rest) come with the image and are
only referenced. A blueprint's outcome is its instance's status:

```sh
docker compose exec -T server ak shell <<'PY'
from authentik.blueprints.models import BlueprintInstance
for b in BlueprintInstance.objects.filter(path__startswith="custom/"): print(b.path, b.status)
PY
```

| Blueprint                         | Sets                                                                                                                                                                                                                                                                                                                              |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `blueprints/passkey-sign-in.yaml` | the default authentication flow: the identification stage offers a passkey as a first factor, which needs no password and no second factor; a password sign-in still ends in the MFA validation stage (`not_configured_action: skip`, so a user with no device passes). No enrollment flow is linked, so there is no sign-up link |
| `blueprints/oidc-test.yaml`       | the application `oidc-test` and its OAuth2 provider (below)                                                                                                                                                                                                                                                                       |

Passkey user verification is `preferred`, the stage's default: a passkey whose
authenticator verifies the user (PIN or biometric) is a second factor in
itself; one that does not is possession alone.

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
`create_recovery_key`, `shell` and `apply_blueprint`.

## Applications

An app gets an OIDC client from a blueprint and a SOPS secret, with no clicks
in the admin UI:

1. Generate the client secret straight into `secrets.sops.env`, never to the
   terminal, from the repository root:

   ```sh
   f=stacks/auth/secrets.sops.env
   { sops decrypt "$f"; printf 'MYAPP_CLIENT_SECRET=%s\n' "$(head -c 300 /dev/urandom | base64 -w0 | tr -dc A-Za-z0-9 | cut -c1-64)"; } \
     | sops encrypt --filename-override "$f" --input-type dotenv --output-type dotenv /dev/stdin > "$f.new" \
     && mv "$f.new" "$f"
   ```

2. Add `MYAPP_CLIENT_SECRET:` under `x-authentik.environment` in
   `compose.yaml`, so Compose passes it through from the decrypted
   environment.
3. Copy `blueprints/oidc-test.yaml` to `blueprints/<app>.yaml`: a provider with
   `client_secret: !Env MYAPP_CLIENT_SECRET`, the app's `redirect_uris`
   (`strict` matching) and a `client_id`, plus an `authentik_core.application`
   whose `provider` is `!KeyOf provider`. Its OIDC discovery document is then
   `https://oidc.leclabs.ai/application/o/<slug>/.well-known/openid-configuration`.
4. `mise run up auth`. The app's own deploy reads the same secret through its
   stack's `secrets.sops.env`.

A client's sign-in is allowed to every authenticated user until a policy
binding on its application says otherwise. Authentik honours PKCE when a client
sends a `code_challenge` and has no setting that requires it, so a client that
should be bound to PKCE sends it itself; `oidc-test` is exercised that way.

## Locked out

The recovery link is the first way back in, for a lost password or a lost
passkey. It needs no mail and no recovery flow. From `stacks/auth/` on the
stack host, run it in your own terminal, since it prints a live login link:

```sh
docker compose exec server ak create_recovery_key 15 <user>
```

The link is valid for 15 minutes and for one use. It prints as a path,
`/recovery/use-token/<key>/`; open it on `https://oidc.leclabs.ai`. It signs the
user in and lands on `/if/user/`, where they set a password or register a new
passkey. Reuse gives a 404.

To set a password directly instead: in 2026.11 `User.set_password` raises,
because passwords are `PasswordDevice`s, set through
`PasswordDevice.set_password`. `NEWPW` reaches the container through the
environment, so it never appears in a process list or a log:

```sh
read -rs NEWPW && export NEWPW
docker compose exec -T -e NEWPW server ak shell <<'PY'
import os
from authentik.core.models import User
from authentik.stages.password.models import PasswordDevice
PasswordDevice.set_password(User.objects.get(username="lex"), os.environ["NEWPW"])
PY
unset NEWPW
```

A password sign-in still asks for the passkey while the user has one; the
recovery link does not.
