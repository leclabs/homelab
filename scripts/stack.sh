# Sourced by the deploy tasks in mise.toml, from the repo root, with `stack` set:
# fails when stacks/$stack/compose.yaml is absent, else changes into the stack.
: "${stack:?stack is not set}"
if [ ! -f "stacks/$stack/compose.yaml" ]; then
  echo "error: stacks/$stack/compose.yaml not found; stack '$stack' does not exist" >&2
  exit 1
fi
cd "stacks/$stack"
