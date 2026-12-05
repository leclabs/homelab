import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FleetError } from '../src/exec';
import { createGroup, declaredGroups, missingGroups } from '../src/groups';
import { tempHome, testContext } from './helpers';

function fragment(configDir: string, name: string, toml: string): void {
  const dir = join(configDir, 'conf.d', name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'mise.toml'), toml);
}

describe('declaredGroups', () => {
  it('reads [bootstrap.groups.*] and each user entry’s groups, system only where declared', () => {
    const dir = tempHome();
    fragment(
      dir,
      'fleet-docker',
      '[bootstrap.groups.docker]\nsystem = true\n\n[bootstrap.groups.render]\n',
    );
    fragment(
      dir,
      'fleet-host',
      '[bootstrap.users.ada]\ngroup = "ada"\ngroups = ["docker", "video"]\n',
    );
    expect(declaredGroups(dir)).toEqual([
      { name: 'docker', system: true },
      { name: 'render', system: false },
      { name: 'video', system: false },
    ]);
  });

  it('reads only the fleet fragments, which fleet renders', () => {
    const dir = tempHome();
    fragment(dir, 'mine', '[bootstrap.groups.mine]\n');
    writeFileSync(
      join(dir, 'config.toml'),
      '[bootstrap.groups.global]\nsystem = true\n',
    );
    fragment(dir, 'fleet-base', '[tools]\nnode = "lts"\n');
    expect(declaredGroups(dir)).toEqual([]);
  });

  it('is empty where there is no conf.d', () => {
    expect(declaredGroups(tempHome())).toEqual([]);
  });
});

describe('missingGroups', () => {
  it('names the groups getent does not find, by its exit 2', async () => {
    const ctx = testContext(tempHome(), {
      answer: (call) => (call.args[1] === 'gone' ? { code: 2 } : {}),
    });
    const groups = [
      { name: 'here', system: false },
      { name: 'gone', system: true },
    ];
    expect(await missingGroups(ctx.exec, groups)).toEqual([
      { name: 'gone', system: true },
    ]);
    expect(ctx.calls.map((c) => [c.command, ...c.args])).toEqual([
      ['getent', 'group', 'here'],
      ['getent', 'group', 'gone'],
    ]);
  });

  it('fails on a lookup that is broken, which is not a missing group', async () => {
    const ctx = testContext(tempHome(), {
      answer: () => ({ code: 127, stderr: 'getent: not found' }),
    });
    await expect(
      missingGroups(ctx.exec, [{ name: 'docker', system: true }]),
    ).rejects.toThrow(/getent group docker failed \(127\)/);
  });

  it('refuses a name that could be read as an option', async () => {
    const ctx = testContext(tempHome());
    await expect(
      missingGroups(ctx.exec, [{ name: '-f', system: false }]),
    ).rejects.toThrow(FleetError);
    expect(ctx.calls).toEqual([]);
  });
});

describe('createGroup', () => {
  it('runs groupadd, with --system for a system group', async () => {
    const ctx = testContext(tempHome());
    await createGroup(ctx.exec, { name: 'docker', system: true });
    await createGroup(ctx.exec, { name: 'video', system: false });
    expect(ctx.calls.map((c) => [c.command, ...c.args])).toEqual([
      ['groupadd', '--system', 'docker'],
      ['groupadd', 'video'],
    ]);
  });
});
