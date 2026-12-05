#!/bin/sh
# Pre-commit guard (design/decisions/0006): every staged `*.sops.*` file must
# carry SOPS metadata in its staged content, `sops_version=` (dotenv), `sops:`
# (yaml) or `"sops":` (json); a file without it is plaintext in disguise.
set -eu

bad=0
for f in $(git diff --cached --name-only --diff-filter=ACM -- '*.sops.*'); do
  # .sops.yaml is the SOPS configuration, not a secrets file.
  case "$f" in .sops.yaml | */.sops.yaml) continue ;; esac
  if ! git show ":$f" | grep -Eq '^(sops_version=|sops:)|"sops"[[:space:]]*:'; then
    echo "error: $f is staged without SOPS metadata (sops_version / sops:): it is plaintext." >&2
    echo "       Encrypt it first: sops encrypt -i $f" >&2
    bad=1
  fi
done
exit "$bad"
