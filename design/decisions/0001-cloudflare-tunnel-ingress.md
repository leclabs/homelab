# 0001. A Cloudflare Tunnel carries public traffic to the homelab

Decided 2026-12-03, amended 2026-12-05.

- `cloudflared` on ember holds an outbound connection to Cloudflare, the
  locally managed tunnel `ember`. Cloudflare terminates TLS for every public
  name.
- Each public name is a proxied CNAME to `<tunnel-id>.cfargotunnel.com`:
  `*.leclabs.ai`, and `leclabs.ai`, `caraccioli.me`, `bozwell.ai` with their
  `www`.
- The tunnel's ingress rules map each hostname to a service on the Docker
  network `edge`. An unrouted name gets the catch-all 404.
- No inbound port is open on the router; no container publishes a host port.
- ember holds no Cloudflare API token: cloudflared runs on the tunnel's own
  credentials (encrypted with SOPS, 0006), and DNS, tunnel and Access changes
  are made through the operator's Cloudflare connection in omp.

Why: the earlier ingress (port-forward to Caddy with DNS-01 certificates)
broke when the public IP and the LAN changed, and every subdomain returned
Cloudflare's 523. A tunnel needs no open port, no fixed IP, no dynamic DNS and
no certificate on the host. It costs nothing on the Free plan.

Accepted: Cloudflare sees plaintext; a request body is capped at 100 MB on the
Free plan.

Sources: [Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/),
[request limits](https://developers.cloudflare.com/workers/platform/limits/#request-limits).
