# 0006. Secrets are committed encrypted with SOPS and age

Decided 2026-12-04.

- Each stack's secrets are `stacks/<stack>/secrets.sops.env`, values encrypted
  with AES-256-GCM under a per-file data key, the data key encrypted to every
  recipient in `.sops.yaml`.
- Recipients: the age keys of ember, anvil and forge
  (`~/.config/sops/age/keys.txt`, mode 600) and a break-glass key whose
  private half lives only in lex's password manager.
- Plaintext exists only in a process environment (`sops exec-env`) or the
  editor's temp file (`sops edit`).
- Guards: `.gitignore` covers `*.env`, `.env.*`, `.envrc` and decrypted copies
  (`*.dec`, `*.dec.*`, `*.decrypted*`), with `*.sops.env` kept; a pre-commit
  hook rejects a `*.sops.*` file without a `sops:` block; CI runs gitleaks.
- A leaked private key means revoking and re-issuing every secret it could
  open, then `sops updatekeys` without it: published history is immutable.
- Images hold no secrets.

Why: git alone rebuilds a stack host, and the repository stays public.

Sources: [SOPS](https://getsops.io/docs/), [age](https://age-encryption.org/v1).
