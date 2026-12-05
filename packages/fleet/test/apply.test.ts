import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  writeFileSync,
} from 'node:fs';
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
      '--force-dotfiles',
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

  it('writes nothing under the account config on a dry run, and plans against a temporary one', async () => {
    const home = tempHome();
    const confD = join(home, '.config', 'mise', 'conf.d');
    mkdirSync(confD, { recursive: true });
    writeFileSync(join(confD, 'mine.toml'), '[tools]\nnode = "22"\n');
    writeFileSync(join(home, '.config', 'mise', 'config.toml'), '');
    const before = snapshot(home);
    const planned: string[] = [];
    const ctx = testContext(home, {
      answer: (call) => {
        const dir = call.env?.MISE_CONFIG_DIR ?? '';
        planned.push(...readdirSync(join(dir, 'conf.d')), ...readdirSync(dir));
        return {};
      },
    });
    installFakeMise(ctx, home);
    expect(await apply(ctx, { dryRun: true })).toBe(0);
    expect(snapshot(home)).toEqual({
      ...before,
      // the fake mise binary the test put in the home
      [join('fake-bin')]: 'dir',
      [join('fake-bin', 'mise')]: 'file:',
    });
    expect(ctx.calls[0]?.env?.MISE_CONFIG_DIR).not.toBe(
      join(home, '.config', 'mise'),
    );
    // mise saw the rendered fragments and the account's own config.
    expect(planned).toEqual(
      expect.arrayContaining([
        'fleet-base',
        'fleet-linux',
        'mine.toml',
        'config.toml',
      ]),
    );
    expect(existsSync(ctx.calls[0]?.env?.MISE_CONFIG_DIR ?? '')).toBe(false);
    expect(ctx.logs[0]).toMatch(/nothing written/);
  });

  it('upgrades tools when asked, and only then', async () => {
    const home = tempHome();
    const ctx = testContext(home);
    installFakeMise(ctx, home);
    await apply(ctx, { upgrade: true });
    await apply(ctx, {});
    expect(ctx.calls[0]?.args).toEqual([
      'bootstrap',
      '--yes',
      '--only',
      USER_PARTS.join(','),
      '--force-dotfiles',
      '--upgrade',
    ]);
    expect(ctx.calls[1]?.args).not.toContain('--upgrade');
  });

  it('takes over a file the user holds where the baseline links, and saves it first', async () => {
    const home = tempHome();
    const gitConfig = join(home, '.config', 'git', 'config');
    mkdirSync(join(home, '.config', 'git'), { recursive: true });
    writeFileSync(gitConfig, '[user]\n\tname = Ada\n');
    const ctx = testContext(home);
    installFakeMise(ctx, home);

    expect(await apply(ctx)).toBe(0);

    // mise is told to replace what is in the way, and the original is already saved.
    expect(ctx.calls[0]?.args).toContain('--force-dotfiles');
    const saved = ctx.logs.filter((line) => line.includes(gitConfig));
    expect(saved).toHaveLength(1);
    const backup = /saved it as (.+)$/.exec(saved[0] ?? '')?.[1] ?? '';
    expect(backup).toContain(join(home, '.local', 'share', 'fleet', 'backups'));
    expect(readFileSync(backup, 'utf8')).toBe('[user]\n\tname = Ada\n');
    expect(backup.endsWith(join('.config', 'git', 'config'))).toBe(true);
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
      /git not found.*fleet apply --machine/,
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
  it('asks sudo to run this same node and script, so a stock sudo path does not matter', async () => {
    const home = tempHome();
    const ctx = testContext(home);
    expect(await apply(ctx, { machine: true })).toBe(0);
    expect(ctx.calls).toHaveLength(1);
    expect(ctx.calls[0]).toMatchObject({
      command: 'sudo',
      args: [
        '/opt/node/bin/node',
        '/opt/fleet/dist/fleet.js',
        'apply',
        '--machine',
      ],
      inherit: true,
    });
    // Nothing is rendered or run as the user: the root process does that.
    expect(existsSync(join(home, '.config'))).toBe(false);
  });

  it('hands its flags to the root process', async () => {
    const ctx = testContext(tempHome());
    await apply(ctx, { machine: true, dryRun: true, upgrade: true });
    expect(ctx.calls[0]?.args.slice(2)).toEqual([
      'apply',
      '--machine',
      '--dry-run',
      '--upgrade',
    ]);
  });

  it("reports sudo's exit code", async () => {
    const ctx = testContext(tempHome(), { answer: () => ({ code: 1 }) });
    expect(await apply(ctx, { machine: true })).toBe(1);
  });

  it('says so when there is no sudo', async () => {
    const ctx = testContext(tempHome(), { answer: () => ({ code: 127 }) });
    await expect(apply(ctx, { machine: true })).rejects.toThrow(
      /sudo not found/,
    );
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
    expect(call?.args).not.toContain('--upgrade');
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

  it('upgrades packages when the operator asks', async () => {
    const home = tempHome();
    const ctx = testContext(home, { platform: platformAt(home, { euid: 0 }) });
    installFakeMise(ctx, home);
    await apply(ctx, { machine: true, upgrade: true });
    expect(ctx.calls[0]?.args).toEqual([
      'bootstrap',
      '--yes',
      '--only',
      MACHINE_PARTS.join(','),
      '--upgrade',
    ]);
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

/** Every path under a directory, with its kind, relative to it. */
function snapshot(root: string, dir = root): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    const stat = lstatSync(path);
    const key = path.slice(root.length + 1);
    if (stat.isSymbolicLink()) out[key] = `link:${readlinkSync(path)}`;
    else if (stat.isDirectory()) {
      out[key] = 'dir';
      Object.assign(out, snapshot(root, path));
    } else out[key] = `file:${readFileSync(path, 'utf8')}`;
  }
  return out;
}
