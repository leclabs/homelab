# placeholder

nginx serving one static page per public domain until its app takes the domain
over (`design/architecture/homelab.md`). The container publishes no host port
and joins the external network `edge`, where cloudflared reaches it as
`http://placeholder:80`.

| Host             | Answers                                           |
| ---------------- | ------------------------------------------------- |
| `leclabs.ai`     | `sites/leclabs.ai/index.html` at `/`, else 404    |
| `caraccioli.me`  | `sites/caraccioli.me/index.html` at `/`, else 404 |
| `bozwell.ai`     | `sites/bozwell.ai/index.html` at `/`, else 404    |
| `www.<domain>`   | 301 to `https://<domain>` with the request URI    |
| any other `Host` | 404                                               |

The pages are static HTML with inline CSS, no JavaScript and
`<meta name="robots" content="noindex">`. `nginx.conf` replaces the image's own
configuration, sets `server_tokens off`, and runs on a read-only root
filesystem with tmpfs for `/run`, `/tmp` and `/var/cache/nginx`.

## Deploy

From the repository root on the stack host:

```sh
mise run up placeholder
```

The stack has no secrets. `nginx.conf` and `sites/` are bind-mounted: a page
edit shows at once, and an `nginx.conf` edit applies after
`docker compose restart` in `stacks/placeholder/`.

## Check

From a throwaway container on `edge`:

```sh
docker run --rm --network edge curlimages/curl:8.23.0@sha256:3fb7e13e5d179a845c97d78204f3f1064d1907037f26a3ebf91710571151fd93 \
  -si -H 'Host: leclabs.ai' http://placeholder/
```

## Hand a domain to its app

Point the domain's hostnames in `stacks/edge/config.yml` at the app's service,
then `mise run up edge`, and delete the domain's `server` blocks and
`sites/<domain>/` here.
