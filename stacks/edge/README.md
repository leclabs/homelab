# edge

cloudflared, the connector of the locally managed Cloudflare Tunnel `ember`
(`design/decisions/0001`). It is the only route in: no container publishes a
host port, and every public service joins the external network `edge`, which
cloudflared reaches by service name.

| File               | Holds                                                                                      |
| ------------------ | ------------------------------------------------------------------------------------------ |
| `compose.yaml`     | the `cloudflared` service, its image pinned by digest, on `edge`                           |
| `config.yml`       | the tunnel ID and the ingress rules, mounted read-only                                     |
| `secrets.sops.env` | `TUNNEL_CRED_CONTENTS`, the tunnel's credentials JSON, encrypted (`design/decisions/0006`) |

Ingress today: `leclabs.ai`, `caraccioli.me`, `bozwell.ai` and each `www` go to
`http://placeholder:80`; every other name gets `http_status:404`.

## Deploy

From the repository root on the stack host, with the `placeholder` stack up
(or whichever service the ingress names):

```sh
mise run up edge
```

`up` creates `edge` when missing and decrypts `secrets.sops.env` into the
process environment, from which Compose passes `TUNNEL_CRED_CONTENTS` to the
container. Nothing is written to disk in plaintext.

## Add a public name

1. Put the service on `edge`.
2. Add `hostname` and `service: http://<service>:<port>` above the catch-all in
   `config.yml`.
3. `mise run up edge`.

A name outside `*.leclabs.ai` also needs a proxied CNAME to
`<tunnel-id>.cfargotunnel.com`.
