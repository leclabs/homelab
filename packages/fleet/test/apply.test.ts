import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { apply } from '../src/apply';
import { FleetError } from '../src/exec';
import { saveHost } from '../src/host';
import { MACHINE_PARTS, USER_PARTS } from '../src/mise';
import { platformAt, tempHome, testContext } from './helpers';

describe('fleet apply, the user layer', () => {
  it('renders the baseline, then runs the user parts of mise bootstrap as the account', async () => {
    const home = tempHome();
    const ctx = testContext(home, {
      platform: platformAt(home, { user: 'ada' }),
    });
    const mise = installFakeMise(ctx, home);
    saveHost(home, { icon: '🔥' });

    expect(await apply(ctx)).toBe(0);

    expect(
      existsSync(
        join(home, '.config', 'mise', 'conf.d', 'fleet-base', 'mise.toml'),
      ),
    ).toBe(true);
    expect(ctx.calls).toHaveLength(1);
    const [call] = ctx.calls;
    expect(call?.command).toBe(mise);
    expect(call?.args).toEqual([
      'bootstrap',
      '--yes',
      '--only',
      USER_PARTS.join(','),
    ]);
    expect(call?.inherit).toBe(true);
    expect(call?.env?.MISE_SYSTEM_PACKAGES_SUDO).toBe('false');
    expect(call?.env?.MISE_CONFIG_DIR).toBe(join(home, '.config', 'mise'));
  });

  it('never asks mise for a machine part', async () => {
    const home = tempHome();
    const ctx = testContext(home);
    installFakeMise(ctx, home);
    await apply(ctx);
    const only = ctx.calls[0]?.args[3]?.split(',') ?? [];
    expect(
      only.filter((part) =>
        (MACHINE_PARTS as readonly string[]).includes(part),
      ),
    ).toEqual([]);
  });

  it('reports the exit code of mise and stops there', async () => {
    const home = tempHome();
    saveHost(home, { wallpaper: '/tmp/a.jpg' });
    const ctx = testContext(home, { answer: () => ({ code: 3 }) });
    installFakeMise(ctx, home);
    expect(await apply(ctx)).toBe(3);
    expect(ctx.calls).toHaveLength(1);
  });

  it('passes --dry-run through and leaves the wallpaper alone', async () => {
    const home = tempHome();
    saveHost(home, { wallpaper: '/tmp/a.jpg' });
    const ctx = testContext(home);
    installFakeMise(ctx, home);
    expect(await apply(ctx, { dryRun: true })).toBe(0);
    expect(ctx.calls[0]?.args).toContain('--dry-run');
    expect(ctx.calls).toHaveLength(1);
  });

  it('applies the wallpaper from host.toml once mise has finished', async () => {
    const home = tempHome();
    saveHost(home, { wallpaper: 'https://example.com/a.jpg' });
    const ctx = testContext(home, {
      env: { XDG_CURRENT_DESKTOP: 'ubuntu:GNOME' },
    });
    installFakeMise(ctx, home);
    expect(await apply(ctx)).toBe(0);
    expect(ctx.calls.map((call) => call.command).slice(1)).toContain(
      'gsettings',
    );
  });

  it('runs on a host with no host.toml, as the baseline with its defaults', async () => {
    const home = tempHome();
    const ctx = testContext(home);
    installFakeMise(ctx, home);
    expect(await apply(ctx)).toBe(0);
    expect(ctx.logs[0]).toContain('base, linux');
  });

  it('refuses when git or curl is missing, and says how to get git', async () => {
    const home = tempHome();
    const ctx = testContext(home, {
      hasCommand: (command) => command !== 'git',
    });
    installFakeMise(ctx, home);
    await expect(apply(ctx)).rejects.toThrow(
      /git not found.*sudo fleet apply --machine/,
    );
    expect(ctx.calls).toEqual([]);
  });

  it('refuses a layer the host cannot take before it runs anything', async () => {
    const home = tempHome();
    saveHost(home, { layers: ['docker'] });
    const ctx = testContext(home, {
      platform: platformAt(home, { os: 'macos' }),
    });
    installFakeMise(ctx, home);
    await expect(apply(ctx)).rejects.toThrow(FleetError);
    expect(ctx.calls).toEqual([]);
  });

  it('refuses to run the user layer under sudo, where it would configure root', async () => {
    const home = tempHome();
    const ctx = testContext(home, {
      platform: platformAt(home, { euid: 0 }),
      env: { SUDO_USER: 'ada' },
    });
    await expect(apply(ctx)).rejects.toThrow(/run `fleet apply`/);
    expect(ctx.calls).toEqual([]);
  });
});

describe('fleet apply --machine', () => {
  it('needs root', async () => {
    const home = tempHome();
    const ctx = testContext(home);
    await expect(apply(ctx, { machine: true })).rejects.toThrow(
      /sudo fleet apply --machine/,
    );
    expect(ctx.calls).toEqual([]);
  });

  it("runs the machine parts of mise bootstrap against the invoking account's config", async () => {
    const home = tempHome();
    saveHost(home, { layers: ['docker'] });
    const ctx = testContext(home, {
      platform: platformAt(home, { euid: 0, user: 'ada', group: 'ada' }),
      env: { SUDO_USER: 'ada', PATH: '/usr/bin' },
    });
    installFakeMise(ctx, home);
    expect(await apply(ctx, { machine: true })).toBe(0);
    const [call] = ctx.calls;
    expect(call?.args).toEqual([
      'bootstrap',
      '--yes',
      '--only',
      MACHINE_PARTS.join(','),
    ]);
    expect(call?.env?.MISE_CONFIG_DIR).toBe(join(home, '.config', 'mise'));
    expect(call?.env?.MISE_SYSTEM_PACKAGES_MANAGERS).toBe('apt,snap');
    expect(
      existsSync(
        join(home, '.config', 'mise', 'conf.d', 'fleet-docker', 'mise.toml'),
      ),
    ).toBe(true);
  });

  it('does not require git or curl, which it is there to install', async () => {
    const home = tempHome();
    const ctx = testContext(home, {
      platform: platformAt(home, { euid: 0 }),
      hasCommand: () => false,
    });
    installFakeMise(ctx, home);
    expect(await apply(ctx, { machine: true })).toBe(0);
  });

  it('leaves the wallpaper to the user layer', async () => {
    const home = tempHome();
    saveHost(home, { wallpaper: '/tmp/a.jpg' });
    const ctx = testContext(home, { platform: platformAt(home, { euid: 0 }) });
    installFakeMise(ctx, home);
    await apply(ctx, { machine: true });
    expect(ctx.calls).toHaveLength(1);
  });
});

/** Puts a `mise` file where the context's PATH finds it; the context's exec runs nothing. */
function installFakeMise(
  ctx: { env: NodeJS.ProcessEnv },
  home: string,
): string {
  const bin = join(home, 'fake-bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, 'mise'), '');
  ctx.env.PATH = `${bin}:${ctx.env.PATH ?? ''}`;
  return join(bin, 'mise');
}
