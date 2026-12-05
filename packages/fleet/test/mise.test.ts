import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FleetError } from '../src/exec';
import {
  BOOTSTRAP_PARTS,
  bootstrapArgs,
  LEFT_OUT_PARTS,
  locateMise,
  MACHINE_PARTS,
  miseEnv,
  USER_PARTS,
} from '../src/mise';
import { platformAt } from './helpers';

describe('the user/machine split', () => {
  it('gives no part to both scopes', () => {
    const user = new Set<string>(USER_PARTS);
    expect(MACHINE_PARTS.filter((part) => user.has(part))).toEqual([]);
  });

  it('places every bootstrap part exactly once: user, machine or deliberately left out', () => {
    const placed = [...USER_PARTS, ...MACHINE_PARTS, ...LEFT_OUT_PARTS];
    expect(new Set(placed).size).toBe(placed.length);
    expect([...placed].sort()).toEqual([...BOOTSTRAP_PARTS].sort());
  });

  it('leaves out compose and ssh, which the baseline declares none of', () => {
    expect([...LEFT_OUT_PARTS].sort()).toEqual(['compose', 'ssh']);
  });

  // The constant pins mise's parts; this holds it to the mise on the machine
  // that runs the tests, where there is one.
  const live = (() => {
    try {
      execFileSync('mise', ['--version'], { stdio: 'ignore' });
      return true;
    } catch {
      return false;
    }
  })();
  it.skipIf(!live)('lists the parts the installed mise accepts', () => {
    let output = '';
    try {
      execFileSync('mise', ['bootstrap', '--only', 'no-such-part'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      output = String((error as { stderr?: string }).stderr);
    }
    const listed = /possible values: ([^\]]+)\]/.exec(output)?.[1];
    // An older mise names fewer parts, a newer one more: only a part fleet
    // names that mise rejects is a failure here.
    if (listed) {
      const accepted = new Set(listed.split(', '));
      expect(BOOTSTRAP_PARTS.filter((part) => !accepted.has(part))).toEqual([]);
    }
  });

  it('keeps what needs root in the machine scope', () => {
    for (const part of [
      'accounts',
      'files',
      'packages',
      'services',
      'firewall',
      'user',
      'final-hook',
    ]) {
      expect(MACHINE_PARTS).toContain(part);
    }
  });

  it('keeps what lives in a home in the user scope', () => {
    for (const part of [
      'repos',
      'dotfiles',
      'mise-shell-activate',
      'linux-systemd-units',
      'macos-launchd-agents',
      'tools',
      'task',
    ]) {
      expect(USER_PARTS).toContain(part);
    }
  });

  it('runs each scope as an explicit list of parts, never as everything but a list', () => {
    expect(bootstrapArgs('user')).toEqual([
      'bootstrap',
      '--yes',
      '--only',
      USER_PARTS.join(','),
      '--force-dotfiles',
    ]);
    expect(bootstrapArgs('machine')).toEqual([
      'bootstrap',
      '--yes',
      '--only',
      MACHINE_PARTS.join(','),
    ]);
  });

  it('upgrades only when asked, in either scope', () => {
    expect(bootstrapArgs('user')).not.toContain('--upgrade');
    expect(bootstrapArgs('machine')).not.toContain('--upgrade');
    expect(bootstrapArgs('user', { upgrade: true })).toContain('--upgrade');
    expect(bootstrapArgs('machine', { upgrade: true })).toContain('--upgrade');
  });

  it('takes over the baseline paths in the user run alone', () => {
    expect(bootstrapArgs('user')).toContain('--force-dotfiles');
    expect(bootstrapArgs('machine')).not.toContain('--force-dotfiles');
  });

  it('passes --dry-run through', () => {
    expect(bootstrapArgs('user', { dryRun: true })).toContain('--dry-run');
    expect(bootstrapArgs('user')).not.toContain('--dry-run');
  });
});

describe('the environment of a mise run', () => {
  const platform = platformAt('/home/ada', { user: 'ada' });

  it('points both scopes at the account mise config, whoever runs mise', () => {
    for (const scope of ['user', 'machine'] as const) {
      expect(miseEnv(scope, platform, {}).MISE_CONFIG_DIR).toBe(
        '/home/ada/.config/mise',
      );
    }
  });

  it('never lets the user run elevate', () => {
    const env = miseEnv('user', platform, {});
    expect(env.MISE_SYSTEM_PACKAGES_SUDO).toBe('false');
    expect(env.MISE_SYSTEM_PACKAGES_MANAGERS).toBeUndefined();
  });

  it('limits the machine run to the package managers root should drive', () => {
    expect(miseEnv('machine', platform, {}).MISE_SYSTEM_PACKAGES_MANAGERS).toBe(
      'apt,snap',
    );
    expect(
      miseEnv('machine', platformAt('/Users/ada', { os: 'macos' }), {})
        .MISE_SYSTEM_PACKAGES_MANAGERS,
    ).toBe('brew,brew-cask');
    expect(
      miseEnv('machine', platform, {}).MISE_SYSTEM_PACKAGES_SUDO,
    ).toBeUndefined();
  });

  it("puts the account's ~/.local/bin first on PATH and keeps the rest", () => {
    expect(
      miseEnv('user', platform, { PATH: '/usr/bin:/bin', LANG: 'C' }),
    ).toMatchObject({
      PATH: '/home/ada/.local/bin:/usr/bin:/bin',
      LANG: 'C',
    });
  });

  it("puts Homebrew's prefix next on macOS, so a task finds Homebrew's git before Apple's", () => {
    const mac = platformAt('/Users/ada', { os: 'macos' });
    expect(miseEnv('user', mac, { PATH: '/usr/bin' }).PATH).toBe(
      '/Users/ada/.local/bin:/opt/homebrew/bin:/opt/homebrew/sbin:/usr/bin',
    );
  });
});

describe('locating mise', () => {
  it('prefers the one on PATH', () => {
    const found = locateMise(
      { PATH: '/opt/bin:/usr/bin' },
      '/home/ada',
      (p) => p === '/opt/bin/mise' || p === '/home/ada/.local/bin/mise',
    );
    expect(found).toBe('/opt/bin/mise');
  });

  it('finds the one mise.run installs when sudo has stripped PATH', () => {
    const home = '/home/ada';
    expect(
      locateMise(
        { PATH: '/usr/bin' },
        home,
        (p) => p === join(home, '.local', 'bin', 'mise'),
      ),
    ).toBe('/home/ada/.local/bin/mise');
  });

  it('says how to install mise when there is none', () => {
    expect(() =>
      locateMise({ PATH: '/usr/bin' }, '/home/ada', () => false),
    ).toThrow(FleetError);
    expect(() =>
      locateMise({ PATH: '/usr/bin' }, '/home/ada', () => false),
    ).toThrow(/mise\.run/);
  });
});
