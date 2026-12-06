# The homelab's architecture

```mermaid
flowchart LR
  user[Browser, app, MCP client] --> cf[Cloudflare edge<br/>DNS, TLS, Access]
  cf --> tunnel[Tunnel ember]
  tunnel --- cfd[edge: cloudflared]
  cfd --> placeholder[placeholder]
  cfd --> auth[auth: authentik<br/>oidc.leclabs.ai]
  cfd --> app[app stacks]
  app -. OIDC .-> auth
  backup[backup: restic] --> r2[(R2 homelab-backup)]
  uptime[Worker uptime] --> cf
```

## Components

| Component     | Is                                                                                  | Decision |
| ------------- | ----------------------------------------------------------------------------------- | -------- |
| stack host    | a fleet host with the `docker` layer that runs stacks; ember today                  | 0002     |
| `edge`        | cloudflared, the tunnel's connector; the only route in                              | 0001     |
| `placeholder` | nginx serving one static page per public domain until its app takes the domain over | 0001     |
| `auth`        | authentik server and worker, PostgreSQL                                             | 0003     |
| `backup`      | restic, run nightly by a user timer                                                 | 0007     |
| `renovate`    | Renovate, run nightly by a user timer                                               | 0005     |
| `uptime`      | a Worker that probes from outside                                                   | 0012     |
| fleet tool    | applies the baseline to the host it runs on, and checks that host against it        | 0011     |

## Networks

- `edge`: external Docker network. A stack's public service joins it, and
  cloudflared reaches it by service name.
- Each stack's own network is `internal: true`; its databases join only that.

## Layout

| Path                              | Holds                                        |
| --------------------------------- | -------------------------------------------- |
| `packages/fleet/`                 | the fleet tool                               |
| `design/model/<context>/`         | the domain model, one record per concept     |
| `stacks/<stack>/compose.yaml`     | one Compose project, images pinned by digest |
| `stacks/<stack>/secrets.sops.env` | its secrets (0006)                           |
| `stacks/edge/config.yml`          | the tunnel's ingress rules                   |
| `images/<image>/Dockerfile`       | an image built on a pinned base              |
| `workers/<worker>/`               | a Cloudflare Worker the homelab runs         |
| `/srv/<stack>/` on the stack host | the stack's state                            |

Naming: a stack is named for its role (`edge`, `auth`, `backup`), never for a
host or a product version.

An acceptance test is titled `<context>/<concept>: <example name>` after the
example it realizes and lives among its package's tests; `cratylus model check`,
the last step of `pnpm check`, binds each example to its test by that title.

## The fleet tool's verify

`fleet verify` (`packages/fleet/src/verify.ts`) reads the host and writes
nothing. What the baseline declares comes from `mise bootstrap status --json`;
what a declared Homebrew package depends on comes from the install receipts
under Homebrew's prefix (`packages/fleet/src/homebrew.ts`, decision 0013).

## Adding a public name

1. Put the service on `edge`.
2. Add `<name>` → `http://<service>:<port>` to `stacks/edge/config.yml`, then
   `mise run up edge`.
3. A name under `*.leclabs.ai` needs no DNS change; another domain needs a
   proxied CNAME to the tunnel.
