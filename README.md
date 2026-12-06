# homelab

leclabs' homelab: the fleet tool that sets up its hosts, and the services
those hosts run, internal and public.

- Architecture: [`design/architecture/homelab.md`](design/architecture/homelab.md)
- Domain model: [`design/model/`](design/model/)
- Decisions: [`design/decisions/`](design/decisions/)
- Fleet tool: [`packages/fleet`](packages/fleet), published as `@leclabs/fleet`
- Work: Linear, team LecLabs (`LEX`), project "homelab launch"

The stacks arrive with the project's next issues.

## Working here

The toolchain is pinned by `package.json` (`devEngines`) and installed by
`mise install`; then `pnpm install`.

- `pnpm check` runs build, lint, typecheck, test and `cratylus model check`,
  which binds each example of the domain model to its acceptance test; CI runs
  the same.
- `mise tasks` lists the deploy tasks, each described there.

## Secrets

A stack's secrets are `stacks/<stack>/secrets.sops.env`, committed only as
SOPS ciphertext to the age recipients in `.sops.yaml`
([decision 0006](design/decisions/0006-secrets-sops-age.md)). `mise install`
brings `sops`, `age` and `gitleaks`; `mise run up <stack>` decrypts the file
into the process environment.

- Edit or create: `sops edit stacks/<stack>/secrets.sops.env`. The plaintext
  lives only in the editor's temp file.
- A host joins: on the host, `age-keygen -pq -o ~/.config/sops/age/keys.txt`
  (mode 600) prints its public key; add that key to `.sops.yaml` under a
  comment naming the host, then `sops updatekeys stacks/<stack>/secrets.sops.env`
  for each secrets file and commit.
- A private key leaks, in this order:
  1. Remove its public key from `.sops.yaml`.
  2. On each secrets file run `sops updatekeys <file>`, then `sops rotate -i <file>`.
     `updatekeys` keeps the data key, so the leaked key's stanza in published
     history still opens it; `rotate` makes a new data key, so values written
     afterwards are out of its reach.
  3. Revoke every secret the key could open at its source, and write the
     re-issued values with `sops edit <file>`.
  4. Commit. History stays published, so the old ciphertext is safe only
     because step 3 killed its secrets.
- Guards: the pre-commit hook rejects a staged `*.sops.*` file without SOPS
  metadata and runs gitleaks on the staged changes; CI runs gitleaks over the
  full history.

## Releasing

A pull request that changes `@leclabs/fleet` carries a changeset
(`pnpm changeset`). On `main`, the `release` workflow runs the check, then
opens or updates one "chore(release): version packages" pull request that
applies the pending changesets; merging it publishes the new version to npm
with provenance, by trusted publishing and no stored token, tags it and
creates the GitHub Release. A host follows npm `latest` or pins a version
(`FLEET_VERSION`).
