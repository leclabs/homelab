---
"@leclabs/fleet": patch
---

`fleet apply --machine` creates the groups the rendered config declares and the host lacks, with `groupadd`, before it runs mise, and a dry run reports them. mise 2026.12 fails `bootstrap` with `ENOENT` on a missing declared group where `/etc/nsswitch.conf` lists `sss` for `group`, as on an Ubuntu desktop managed with sssd.
