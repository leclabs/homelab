# 0008. The tailnet stays on Tailscale's hosted control plane

Decided 2026-12-03.

The homelab runs no Headscale. Hosts reach each other over Tailscale's hosted
tailnet by MagicDNS name.

Why: the tailnet works now, and a self-hosted control plane would add a public
endpoint that bypasses the Cloudflare proxy (0001).
