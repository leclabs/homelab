import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'smol-toml';
import { FRAGMENT_PREFIX } from './baseline';
import { type Exec, FleetError } from './exec';

/** A group the rendered config declares, and whether it is a system group. */
export interface DeclaredGroup {
  name: string;
  system: boolean;
}

/** What `groupadd` accepts on Debian and Ubuntu, narrowed to what cannot be read as an option. */
const GROUP_NAME = /^[A-Za-z_][A-Za-z0-9_.-]{0,31}$/;

function table(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/**
 * The groups the fleet fragments under `<configDir>/conf.d` declare:
 * `[bootstrap.groups.<name>]` (a system group where `system = true`) and each
 * `groups` entry of `[bootstrap.users.<name>]`, which is an ordinary group
 * unless a `[bootstrap.groups.<name>]` says otherwise. Sorted by name.
 */
export function declaredGroups(configDir: string): DeclaredGroup[] {
  const confD = join(configDir, 'conf.d');
  const groups = new Map<string, boolean>();
  const users = new Set<string>();
  if (!existsSync(confD)) return [];
  for (const entry of readdirSync(confD, { withFileTypes: true })) {
    if (!entry.isDirectory() || !entry.name.startsWith(FRAGMENT_PREFIX))
      continue;
    const file = join(confD, entry.name, 'mise.toml');
    if (!existsSync(file)) continue;
    const bootstrap = table(table(parse(readFileSync(file, 'utf8'))).bootstrap);
    for (const [name, group] of Object.entries(table(bootstrap.groups))) {
      groups.set(name, table(group).system === true);
    }
    for (const user of Object.values(table(bootstrap.users))) {
      const listed = table(user).groups;
      if (Array.isArray(listed)) {
        for (const name of listed)
          if (typeof name === 'string') users.add(name);
      }
    }
  }
  for (const name of users) if (!groups.has(name)) groups.set(name, false);
  return [...groups]
    .map(([name, system]) => ({ name, system }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * The declared groups `getent group` does not find. getent exits 2 for a key
 * it cannot find; any other failure means the lookup itself is broken.
 */
export async function missingGroups(
  exec: Exec,
  groups: DeclaredGroup[],
): Promise<DeclaredGroup[]> {
  const missing: DeclaredGroup[] = [];
  for (const group of groups) {
    if (!GROUP_NAME.test(group.name)) {
      throw new FleetError(`cannot create group ${JSON.stringify(group.name)}`);
    }
    const result = await exec('getent', ['group', group.name]);
    if (result.code === 2) missing.push(group);
    else if (result.code !== 0) {
      throw new FleetError(
        `getent group ${group.name} failed (${result.code}): ${result.stderr.trim()}`,
      );
    }
  }
  return missing;
}

/** Creates a group with `groupadd`, a system group with `--system`. */
export async function createGroup(
  exec: Exec,
  group: DeclaredGroup,
): Promise<void> {
  const args = group.system ? ['--system', group.name] : [group.name];
  const result = await exec('groupadd', args);
  if (result.code !== 0) {
    throw new FleetError(
      `groupadd ${args.join(' ')} failed (${result.code}): ${result.stderr.trim()}`,
    );
  }
}
