# 0013. Verify reads a Homebrew package's dependencies from its install receipt

Decided 2026-12-05.

- `fleet verify` learns what a declared Homebrew package depends on from the
  install receipt in the package's own directory,
  `/opt/homebrew/opt/<package>/INSTALL_RECEIPT.json`: each entry of
  `runtime_dependencies` names one dependency in `full_name`, whose last path
  segment is the name of its directory under `/opt/homebrew/opt`.
- Verify follows the receipts from each declared package until no new package
  appears, so a dependency reached through other packages counts as one reached
  directly.
- A package with no readable receipt has no dependencies as far as verify
  knows: a copy it would have accounted for stays a warning, and the run
  neither fails nor stops for it.
- The receipts are read through one module, `packages/fleet/src/homebrew.ts`,
  which also holds Homebrew's prefix; a test gives verify another prefix.
- apt needs no counterpart: it installs dependencies into the OS's
  directories, whose copies verify leaves unreported.

Why: the receipt is the only source on a host the baseline set up. mise's brew
manager installs formulae itself, with no `brew` command on the host
(measured on anvil, 2026-12-05: `which brew` finds none, and each receipt's
`homebrew_version` is `5.1.15 (mise)`), so `brew deps` cannot be asked.
`mise bootstrap status --json` (mise 2026.12.1) lists the declared packages
only. The receipts mise writes list direct dependencies only (measured:
`podman-compose` lists `libyaml`, `podman` and `python@3.15`, and none of
`python@3.15`'s own six), so the walk is what makes the transitive rule hold;
each entry's `declared_directly` flag implies a receipt may also list deeper
ones (an inference), which the walk takes the same way. Reading files keeps
verify writing nothing and adds no subprocess.

Sources: the domain model's `fleet/verify`; Homebrew's
[`Tab`](https://github.com/Homebrew/brew/blob/master/Library/Homebrew/tab.rb),
the class that writes `INSTALL_RECEIPT.json`.
