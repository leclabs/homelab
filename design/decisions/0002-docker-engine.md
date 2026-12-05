# 0002. Stack hosts run Docker Engine and the Compose plugin

Decided 2026-12-03.

- A host that runs stacks opts into the fleet layer `docker`: Docker Engine,
  the CLI, containerd and the buildx and Compose plugins from Docker's apt
  repository, the operator in the `docker` group, the `local` log driver.
- Other hosts keep podman. No desktop UI: an agent operates stack hosts from
  the CLI.

Why: vendors write their self-hosting instructions against Docker Compose
(authentik, Plane); each place podman's Docker socket diverges is a debugging
session.

Sources: [Docker Engine on Ubuntu](https://docs.docker.com/engine/install/ubuntu/),
[authentik Docker Compose install](https://docs.goauthentik.io/install-config/install/docker-compose/).
