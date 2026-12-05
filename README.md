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
- `mise tasks` lists the deploy tasks, each described there.
