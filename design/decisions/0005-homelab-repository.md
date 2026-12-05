# 0005. leclabs/homelab holds the homelab: its hosts' tool and its services

Decided 2026-12-04.

- The homelab is leclabs' own hosts, the toolkit on them, and every service
  leclabs runs on them, internal or public. SaaS leclabs buys and product
  source (leclabs-platform, each app's repository) are outside it.
- `leclabs/homelab` is public, a pnpm workspace in cratylus' layout:
  `packages/fleet` (0011), `stacks/<stack>/` (one Compose project each),
  `images/<image>/` (a Dockerfile only where a stack needs more than its base
  image), `design/`. The Obsidian vault holds documentation only.
- Every image is pinned `name:tag@sha256:digest`; base images in Dockerfiles
  too.
- Deploy is `mise run up <stack>` on the stack host, against the checkout as
  it stands: it decrypts the stack's secrets into the process (0006) and runs
  `docker compose up -d --build`. The operator pulls `main` first; rollback is
  checking out an earlier commit and running `up` again. `up` never pulls, so a
  rollback holds.
- No image registry: the stack host builds from its clone. GHCR comes in when
  a second host runs stacks or builds get heavy; public images need no pull
  credential.
- Renovate runs as `stacks/renovate`, a nightly one-shot on ember with a
  fine-grained token for this repository alone, and opens a PR per new tag or
  digest, its own image included.

Why: a tag can be re-pushed and a digest cannot, so a deploy runs exactly the
reviewed image; one host needs no registry, CI build or control plane. Public,
because the fleet tool is for anyone and secrets are ciphertext.

Sources: [Renovate Docker digest pinning](https://docs.renovatebot.com/docker/#digest-pinning),
[GitHub Container registry](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry).
