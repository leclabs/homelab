import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { tempHome } from './helpers';

const INSTALL = new URL('../install.sh', import.meta.url).pathname;

/**
 * A `mise` that writes a tool entry as mise does: to the file `--path` names,
 * and without one to config.local.toml when that exists (the defect the real
 * `mise use --global` showed), else config.toml. Every other command succeeds.
 */
const STUB = `#!/bin/sh
if [ "$1" = use ]; then
  shift
  file=""
  while [ $# -gt 0 ]; do
    case "$1" in
      --path) file="$2"; shift ;;
      -*) ;;
      *) spec="$1" ;;
    esac
    shift
  done
  dir="$HOME/.config/mise"
  mkdir -p "$dir"
  if [ -z "$file" ]; then
    file="$dir/config.toml"
    [ -f "$dir/config.local.toml" ] && file="$dir/config.local.toml"
  fi
  printf '[tools]\\n"%s" = "latest"\\n' "$spec" >>"$file"
fi
exit 0
`;

function runInstall(home: string) {
  const bin = join(home, 'stub-bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, 'mise'), STUB);
  chmodSync(join(bin, 'mise'), 0o755);
  return spawnSync('sh', [INSTALL], {
    env: { HOME: home, PATH: `${bin}:/usr/bin:/bin` },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

describe('install.sh', () => {
  it("writes the fleet entry to config.toml and leaves the user's config.local.toml as it was", () => {
    const home = tempHome();
    const dir = join(home, '.config', 'mise');
    mkdirSync(dir, { recursive: true });
    const local = '[env]\nSECRET = "hunter2"\n';
    writeFileSync(join(dir, 'config.local.toml'), local);
    const run = runInstall(home);
    expect(run.status, run.stderr).toBe(0);
    expect(readFileSync(join(dir, 'config.toml'), 'utf8')).toContain(
      'npm:@leclabs/fleet[allow_low_downloads=true,node=lts]@latest',
    );
    expect(readFileSync(join(dir, 'config.local.toml'), 'utf8')).toBe(local);
  });

  it('writes config.toml on a host with no mise config', () => {
    const home = tempHome();
    const run = runInstall(home);
    expect(run.status, run.stderr).toBe(0);
    expect(existsSync(join(home, '.config', 'mise', 'config.toml'))).toBe(true);
    expect(existsSync(join(home, '.config', 'mise', 'config.local.toml'))).toBe(
      false,
    );
  });
});
