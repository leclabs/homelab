# 0012. The homelab is monitored from outside it, on Cloudflare

Decided 2026-12-04.

| Failure                 | Detected by                                                                                                         | Alert                                       |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| Tunnel `ember` down     | Cloudflare Notifications, Tunnel Health Alert                                                                       | email                                       |
| A public name failing   | Worker `uptime` (`workers/uptime`): a cron every 5 min requests each public name, expecting 2xx or 3xx; state in KV | email on each change, through Email Routing |
| A timer job not running | the same Worker: each job pings `/ping/<job>` with a token on success; a ping older than 26 h alerts                | email                                       |

Why: every public request reaches the homelab through the tunnel, so a monitor
on a homelab host goes down with what it watches. All of it is within
Cloudflare's free tier.

Sources: [Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/),
[Send emails from Workers](https://developers.cloudflare.com/email-routing/email-workers/send-email-workers/).
