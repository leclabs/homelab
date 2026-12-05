# uptime

The Worker that watches the homelab from outside it (`design/decisions/0012`):
a cron probes the public names, a signed `POST /ping/<job>` is each timer
job's heartbeat, and an email goes to lex on each change of state.

## What it checks

| Check             | Request                                       | Up when |
| ----------------- | --------------------------------------------- | ------- |
| `leclabs.ai`      | `GET https://leclabs.ai/`                     | 2xx-3xx |
| `caraccioli.me`   | `GET https://caraccioli.me/`                  | 2xx-3xx |
| `bozwell.ai`      | `GET https://bozwell.ai/`                     | 2xx-3xx |
| `oidc.leclabs.ai` | `GET https://oidc.leclabs.ai/-/health/ready/` | 2xx     |

| Job        | Heartbeat from                    | Down when        |
| ---------- | --------------------------------- | ---------------- |
| `backup`   | `scripts/backup.sh`, on success   | none within 26 h |
| `renovate` | `scripts/renovate.sh`, on success | none within 26 h |

The cron is `*/5 * * * *`. Redirects are not followed, a probe gives up after
10 s, and a check goes down after two consecutive failures and up again at the
first success. A job is down when its last heartbeat (or, before its first, the
Worker's first sighting of it) is older than its limit, and up again at the
next heartbeat, seen within 5 minutes.

An email goes out only when a check or job changes state, `[uptime] DOWN: <name>`
and `[uptime] RECOVERED: <name>`, naming it and the status or error observed,
from `alerts@leclabs.ai` to `lance.caraccioli@gmail.com` through the
`send_email` binding `ALERTS`, which accepts that destination alone. The email
is sent before the new state is written, so a refused send is found again at
the next tick and the cron invocation fails visibly.

State is in the KV namespace `STATE`: `check:<name>` and `job:<name>` (status,
failure count, since when), `ping:<job>` (the last heartbeat, the signed timestamp in epoch ms) and
`replay:<job>:<timestamp>` (a used heartbeat, expiring after 11 minutes). A
state is written only when it changes.

## Adding a check or a job

Edit `src/config.ts`: a line in `CHECKS` (`name`, `url`, and `below`: `400` for
2xx-3xx, `300` for 2xx) or in `JOBS` (`name` and `maxAgeMs`). Then:

- A job pings with `sh scripts/ping.sh <name>` after it succeeds, from a
  process with `UPTIME_PING_KEY` in its environment (the secrets file of the
  job's stack holds it, `stacks/backup` and `stacks/renovate` today: one
  private key for every job, copied into each file).
- Run `pnpm check`, then deploy.

## Heartbeat authentication

No shared secret. The job signs the message `uptime-ping\n<job>\n<unix seconds>`
with an Ed25519 private key and sends the timestamp and the signature
(base64) in `X-Ping-Timestamp` and `X-Ping-Signature`. The Worker verifies with
the public key in its plain var `PING_PUBLIC_KEY` (raw 32 bytes, base64) and
answers `204`; a missing or wrong signature, a timestamp more than 5 minutes
from its clock, or a `(job, timestamp)` already used answers `401`; an
unknown job `404`.

The private key is `UPTIME_PING_KEY` (PKCS#8 DER, base64) in
`stacks/backup/secrets.sops.env` and `stacks/renovate/secrets.sops.env`,
generated straight into the encrypted file. To rotate it, generate a new pair,
replace `UPTIME_PING_KEY` with `sops edit` in each of those files, put the
public half in `wrangler.json` `vars.PING_PUBLIC_KEY`, and deploy.

The Worker is served at `https://uptime.leclabs.ai` (a Workers custom domain,
so it does not depend on the tunnel); `workers.dev` is off.

## Layout

| Path               | Holds                                                            |
| ------------------ | ---------------------------------------------------------------- |
| `src/config.ts`    | the checks, the jobs and their limits                            |
| `src/state.ts`     | the state transitions and the alert each calls for               |
| `src/run.ts`       | the cron's work: probe, evaluate, alert, then persist            |
| `src/ping-auth.ts` | heartbeat verification                                           |
| `src/index.ts`     | the Worker: `fetch` for `/ping/<job>`, `scheduled` for the cron  |
| `wrangler.json`    | the Worker's configuration; the one source of `dist/deploy.json` |
| `scripts/build.ts` | the build                                                        |
| `test/`            | vitest, with no Workers runtime                                  |

## Build and test

```sh
pnpm --filter uptime build   # dist/index.js and dist/deploy.json
pnpm --filter uptime test
```

The build runs `wrangler deploy --dry-run --outdir`, which bundles and neither
logs in nor deploys, keeps the one ES-module bundle `dist/index.js` and writes
`dist/deploy.json` from `wrangler.json`:

| Field       | Is                                                                                        |
| ----------- | ----------------------------------------------------------------------------------------- |
| `name`      | the script name                                                                           |
| `bundle`    | the bundle file beside it                                                                 |
| `metadata`  | the `metadata` part of the script upload: `main_module`, `compatibility_date`, `bindings` |
| `schedules` | the body of the schedules call                                                            |
| `subdomain` | the body of the subdomain call: `enabled`, `previews_enabled` (workers.dev, off)          |
| `domains`   | one custom domain each: `hostname`, `service`, `zone_name`                                |

Run it locally with no login: `pnpm --filter uptime exec wrangler dev --local
--test-scheduled`, then `curl -X POST localhost:8787/ping/backup` answers `401`,
and `UPTIME_URL=http://localhost:8787 sops exec-env
../../stacks/backup/secrets.sops.env 'sh ../../scripts/ping.sh backup'` answers
`204`. `curl 'localhost:8787/cdn-cgi/handler/scheduled?cron=*/5+*+*+*+*'` runs
the cron.

## Deploy

No Cloudflare API token lives on a host; whoever holds one deploys `dist/`
through the Cloudflare API, no wrangler login:

1. `pnpm --filter uptime build`.
2. Upload the script, `PUT /accounts/{id}/workers/scripts/{name}`, multipart:
   the part `metadata` (`deploy.json`'s `metadata`, `application/json`) and the
   part `index.js` (the bundle, `application/javascript+module`).
3. Set the cron, `PUT /accounts/{id}/workers/scripts/{name}/schedules`, with
   `deploy.json`'s `schedules` as the body.
4. Turn the workers.dev subdomain and its previews off,
   `POST /accounts/{id}/workers/scripts/{name}/subdomain`, with `deploy.json`'s
   `subdomain` as the body.
5. Attach the domain, `PUT /accounts/{id}/workers/domains`, with each entry of
   `domains`.

`wrangler.json` holds the id of the KV namespace `uptime-state`. If the
namespace is ever recreated (`POST /accounts/{id}/storage/kv/namespaces`, title
`uptime-state`), put its new id in `kv_namespaces[0].id` and rebuild; the state
(each check's last status, the last heartbeat) starts empty.

Email Routing must be enabled on `leclabs.ai` with
`lance.caraccioli@gmail.com` a verified destination address.
