# homelab

leclabs' homelab: the fleet tool that sets up its hosts, and the services
those hosts run, internal and public.

- Architecture: [`design/architecture/homelab.md`](design/architecture/homelab.md)
- Decisions: [`design/decisions/`](design/decisions/)
- Work: Linear, team LecLabs (`LEX`), project "homelab launch"

The fleet tool and the stacks arrive with the project's first issues.

## Working here

The toolchain is pinned by `package.json` (`devEngines`) and installed by
`mise install`; then `pnpm install`.

- `pnpm check` runs build, lint, typecheck and test; CI runs the same.
- `mise run up <stack>` on the stack host creates the Docker network `edge` if
  missing, then runs `docker compose up -d --build` in `stacks/<stack>`, with
  the stack's `secrets.sops.env` decrypted into the process when it exists.
- `mise run down <stack>` runs `docker compose down` there.
- `mise run logs <stack>` runs `docker compose logs -f` there.
