# 0006. Secrets are committed encrypted with SOPS and age

Decided 2026-12-04, amended 2026-12-05.

- Each stack's secrets are `stacks/<stack>/secrets.sops.env`, values encrypted
  with AES-256-GCM under a per-file data key, the data key encrypted to every
  recipient in `.sops.yaml`.
- Recipients are age post-quantum hybrid keys (`age1pq1…`, ML-KEM-768 with
  X25519, made by `age-keygen -pq`): each stack host's own
  (`~/.config/sops/age/keys.txt`, mode 600; ember's today, anvil's and forge's
  as they join) and a break-glass key whose private half lives only in lex's
  password manager. Ciphertext in a public repository outlives the keys that
  made it, so the keys resist a quantum attacker too.
- Plaintext exists only in a process environment (`sops exec-env`) or the
  editor's temp file (`sops edit`).
- Guards: `.gitignore` covers `*.env`, `.env.*`, `.envrc` and decrypted copies
  (`*.dec`, `*.dec.*`, `*.decrypted*`), with `*.sops.env` kept; a pre-commit
  hook rejects a `*.sops.*` file without a `sops:` block; CI runs gitleaks.
- A leaked private key: remove its recipient, then on each secrets file
  `sops updatekeys` and `sops rotate -i` (a new data key; `updatekeys` alone
  keeps the old one, which the leaked key still opens from published history),
  then revoke every secret it could open at its source and write the re-issued
  values. Published history is immutable, so revoking is what protects.
- Images hold no secrets.

Why: git alone rebuilds a stack host, and the repository stays public.

Sources: [SOPS](https://getsops.io/docs/), [age](https://age-encryption.org/v1).
