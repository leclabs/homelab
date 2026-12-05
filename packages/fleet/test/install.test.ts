import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { parse } from 'smol-toml';
import { describe, expect, it } from 'vitest';
import { tempHome } from './helpers';

const INSTALL = new URL('../install.sh', import.meta.url).pathname;

/**
 * A `mise` that writes a tool entry as mise does: to the file `--path` names,
 * and without one to config.local.toml when that exists (the defect the real
 * `mise use --global` showed), else config.toml. Every other command succeeds.
 */
const STUB = `#!/bin/sh
if [ "$1" = settings ] && [ "$2" = add ]; then
  dir="$HOME/.config/mise"
  mkdir -p "$dir"
  file="\${MISE_GLOBAL_CONFIG_FILE:-$dir/config.toml}"
  [ -z "$MISE_GLOBAL_CONFIG_FILE" ] && [ -f "$dir/config.local.toml" ] && file="$dir/config.local.toml"
  printf '[settings]\\n%s = ["%s"]\\n' "$3" "$4" >>"$file"
fi
if [ "$1" = use ]; then
  printf '%s' "$MISE_MINIMUM_RELEASE_AGE_EXCLUDES" >"$HOME/use-excludes"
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

function runInstall(home: string, env: Record<string, string> = {}) {
  const bin = join(home, 'stub-bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, 'mise'), STUB);
  chmodSync(join(bin, 'mise'), 0o755);
  return spawnSync('sh', [INSTALL], {
    env: { HOME: home, PATH: `${bin}:/usr/bin:/bin`, ...env },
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

  it('exempts fleet from the release-age hold: in the environment of `mise use` and in config.toml', () => {
    const home = tempHome();
    const dir = join(home, '.config', 'mise');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'config.local.toml'), '[env]\nSECRET = "x"\n');
    const run = runInstall(home);
    expect(run.status, run.stderr).toBe(0);
    expect(readFileSync(join(home, 'use-excludes'), 'utf8')).toBe(
      'npm:@leclabs/fleet',
    );
    const config = parse(readFileSync(join(dir, 'config.toml'), 'utf8')) as {
      settings: { minimum_release_age_excludes: string[] };
    };
    expect(config.settings.minimum_release_age_excludes).toEqual([
      'npm:@leclabs/fleet',
    ]);
    expect(readFileSync(join(dir, 'config.local.toml'), 'utf8')).not.toContain(
      'minimum_release_age',
    );
  });

  it('adds the exemption once however often it runs, and follows latest unless FLEET_VERSION pins', () => {
    const home = tempHome();
    const dir = join(home, '.config', 'mise');
    expect(runInstall(home).status).toBe(0);
    expect(runInstall(home).status).toBe(0);
    const config = readFileSync(join(dir, 'config.toml'), 'utf8');
    expect(config.match(/minimum_release_age_excludes/g)).toHaveLength(1);
    expect(config).toContain('@latest');
    const pinned = tempHome();
    expect(runInstall(pinned, { FLEET_VERSION: '0.1.1' }).status).toBe(0);
    expect(
      readFileSync(join(pinned, '.config', 'mise', 'config.toml'), 'utf8'),
    ).toContain('@0.1.1');
  });
});
