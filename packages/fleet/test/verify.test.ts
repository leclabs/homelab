import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ExecResult } from '../src/exec';
import { saveHost } from '../src/host';
import { STANDARD, differingLines, verify } from '../src/verify';
import {
  type Call,
  type TestContext,
  platformAt,
  tempHome,
  testContext,
} from './helpers';

interface Shell {
  /** Per command: what the shell calls it, and every path PATH offers. */
  commands: Record<string, { kind?: string; paths: string[] }>;
  stderr?: string;
  code?: number;
}

interface World {
  home: string;
  ctx: TestContext;
  /** The three shells' answers, by mode; a test edits them. */
  shells: Record<'interactive' | 'login' | 'non-interactive', Shell>;
  status: { missing: Partial<ExecResult>; json: unknown };
  /** What `dpkg -L <package>` lists. */
  dpkg: Record<string, string[]>;
  /** The other answers, by `command args` line. */
  other: Record<string, Partial<ExecResult>>;
  nodeBin: string;
}

function touchExecutable(path: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, '');
  chmodSync(path, 0o755);
}

const FLAGS: Record<string, keyof World['shells']> = {
  '-ic': 'interactive',
  '-lc': 'login',
  '-c': 'non-interactive',
};

/**
 * A host that matches the baseline: dash from apt, node from mise, claude and
 * omp from their vendors, the standard commands from /usr/bin. A test breaks
 * one thing in the world and runs verify.
 */
function world(): World {
  const home = tempHome();
  const bin = join(home, 'bin');
  touchExecutable(join(bin, 'mise'));
  const nodeBin = join(home, '.local/share/mise/installs/node/26.0.0/bin');
  touchExecutable(join(nodeBin, 'node'));
  for (const vendor of ['claude', 'omp'])
    touchExecutable(join(home, '.local/bin', vendor));

  const commands: Shell['commands'] = {
    sh: { paths: ['/bin/sh'] },
    node: { paths: [join(nodeBin, 'node')] },
    claude: { paths: [join(home, '.local/bin/claude')] },
    omp: { paths: [join(home, '.local/bin/omp')] },
  };
  for (const name of STANDARD) commands[name] = { paths: [`/usr/bin/${name}`] };
  const shell = (): Shell => ({ commands: structuredClone(commands) });
  const w: World = {
    home,
    ctx: undefined as never,
    shells: {
      interactive: shell(),
      login: shell(),
      'non-interactive': shell(),
    },
    status: {
      missing: { stdout: 'packages  apt:dash  0.5  installed\n' },
      json: { packages: { apt: { packages: [{ package: 'dash' }] } } },
    },
    dpkg: { dash: ['/.', '/bin', '/bin/sh', '/usr/share/doc/dash'] },
    other: {},
    nodeBin,
  };
  /** What a shell prints for the probe: each command's kind, then its paths. */
  const probeOutput = (mode: keyof World['shells'], names: string[]) => {
    const { commands: table } = w.shells[mode];
    return names.flatMap((name) => {
      const entry = table[name];
      return entry
        ? [
            `@@kind\t${name}\t${entry.kind ?? 'command'}`,
            ...entry.paths.map((path) => `@@path\t${name}\t${path}`),
          ]
        : [`@@kind\t${name}\tnone`];
    });
  };
  const answer = (call: Call): Partial<ExecResult> => {
    const line = [call.command, ...call.args].join(' ');
    if (call.command === '/bin/zsh') {
      const mode = FLAGS[call.args[0] ?? ''] ?? 'login';
      const { stderr = '', code = 0 } = w.shells[mode];
      const out = probeOutput(mode, call.args.slice(3));
      return { stdout: `${out.join('\n')}\n`, stderr, code };
    }
    if (call.command === 'script') {
      // The interactive shell runs under a terminal: its stdout ends lines
      // with \r\n, and its stderr goes to the file the command line names.
      const command = call.args.find((arg) => arg.includes("'-ic'")) ?? '';
      const words = [...command.matchAll(/'((?:[^']|'\\'')*)'/g)].map(
        (match) => match[1] ?? '',
      );
      const names = words.slice(words.indexOf('probe') + 1, -1);
      const { stderr = '', code = 0 } = w.shells.interactive;
      writeFileSync(words.at(-1) ?? '', stderr);
      const out = probeOutput('interactive', names);
      return { stdout: `${out.join('\r\n')}\r\n`, code };
    }
    if (call.args.join(' ') === 'bootstrap status --missing') {
      return w.status.missing;
    }
    if (call.args.join(' ') === 'bootstrap status --json') {
      return { stdout: JSON.stringify(w.status.json) };
    }
    if (call.command === 'dpkg' && call.args[0] === '-L') {
      return { stdout: (w.dpkg[call.args[1] ?? ''] ?? []).join('\n') };
    }
    if (call.args[0] === 'bin-paths') return { stdout: `${nodeBin}\n` };
    return w.other[line] ?? {};
  };
  w.ctx = testContext(home, { answer });
  w.ctx.env.PATH = bin;
  return w;
}

const failures = (w: World) =>
  w.ctx.logs.filter((line) => line.startsWith('  ✗ ')).join('\n');
const warnings = (w: World) =>
  w.ctx.logs.filter((line) => line.startsWith('  ! ')).join('\n');

describe('fleet verify', () => {
  it('passes on a host that matches the baseline', async () => {
    const w = world();
    expect(await verify(w.ctx)).toBe(0);
    expect(w.ctx.logs).toEqual(['12 commands checked, 0 failures, 0 warnings']);
  });

  it('runs mise bootstrap status --missing against the account, as the user layer', async () => {
    const w = world();
    await verify(w.ctx);
    const call = w.ctx.calls.find((c) => c.args.includes('--missing'));
    expect(call?.args).toEqual(['bootstrap', 'status', '--missing']);
    expect(call?.env?.MISE_CONFIG_DIR).toBe(join(w.home, '.config/mise'));
  });

  it('fails naming what mise reports missing', async () => {
    const w = world();
    w.status.missing = {
      code: 1,
      stdout: [
        'packages  apt:dash  0.5  installed',
        'tools     yq@0.0.1    0.0.1  missing',
        'Last applied 1h ago (2026-12-05T04:34:34Z) by lex with mise 2026.12.1',
      ].join('\n'),
    };
    expect(await verify(w.ctx)).toBe(1);
    expect(failures(w)).toMatch(/tools\s+yq@0\.0\.1\s+0\.0\.1\s+missing/);
    expect(failures(w)).not.toMatch(/dash|Last applied/);
  });

  it('passes when mise exits non-zero only for entries the host skips', async () => {
    const w = world();
    w.status.missing = {
      code: 1,
      stdout: 'packages  snap:slack  skipped (snap not found)\n',
    };
    expect(await verify(w.ctx)).toBe(0);
  });

  it('fails with what mise said when it exits non-zero naming no line', async () => {
    const w = world();
    w.status.missing = { code: 2, stderr: 'mise ERROR boom' };
    expect(await verify(w.ctx)).toBe(1);
    expect(failures(w)).toMatch(/boom/);
  });

  it('fails when mise bootstrap status prints no JSON', async () => {
    const w = world();
    w.status.json = undefined;
    expect(await verify(w.ctx)).toBe(1);
    expect(failures(w)).toMatch(/did not print JSON/);
  });

  it('names a declared package whose command is gone from every shell', async () => {
    const w = world();
    for (const shell of Object.values(w.shells)) {
      shell.commands.sh = { paths: [] };
    }
    expect(await verify(w.ctx)).toBe(1);
    expect(failures(w)).toMatch(/\[interactive\] sh does not resolve/);
    expect(failures(w)).toMatch(/\[login\] sh does not resolve/);
    expect(failures(w)).toMatch(/\[non-interactive\] sh does not resolve/);
  });

  it('fails a command that resolves elsewhere in one shell only', async () => {
    const w = world();
    w.shells.login.commands.node = { paths: ['/usr/local/bin/node'] };
    expect(await verify(w.ctx)).toBe(1);
    expect(failures(w)).toMatch(
      /\[login\] node resolves to \/usr\/local\/bin\/node/,
    );
    expect(failures(w)).not.toMatch(/\[interactive\]|\[non-interactive\]/);
  });

  it('follows symlinks to the package that provides a command', async () => {
    const w = world();
    const link = join(w.home, '.local/bin/node');
    symlinkSync(join(w.nodeBin, 'node'), link);
    w.shells.login.commands.node = { paths: [link] };
    expect(await verify(w.ctx)).toBe(0);
  });

  it('resolves a mise shim through mise which', async () => {
    const w = world();
    const shim = join(w.home, '.local/share/mise/shims/node');
    touchExecutable(shim);
    w.shells['non-interactive'].commands.node = { paths: [shim] };
    w.other[`${join(w.home, 'bin/mise')} which node`] = {
      stdout: `${join(w.nodeBin, 'node')}\n`,
    };
    expect(await verify(w.ctx)).toBe(0);
    w.other[`${join(w.home, 'bin/mise')} which node`] = {
      stdout: '/usr/bin/true\n',
    };
    expect(await verify(w.ctx)).toBe(1);
    expect(failures(w)).toMatch(/\[non-interactive\] node resolves to/);
  });

  it('fails an alias and a function hiding a declared command', async () => {
    const w = world();
    w.shells.interactive.commands.node = {
      kind: 'alias',
      paths: [join(w.nodeBin, 'node')],
    };
    w.shells.interactive.commands.sh = {
      kind: 'function',
      paths: ['/bin/sh'],
    };
    expect(await verify(w.ctx)).toBe(1);
    expect(failures(w)).toMatch(/node is an alias hiding the declared command/);
    expect(failures(w)).toMatch(/sh is a function hiding the declared command/);
  });

  it.each(STANDARD)('fails when %s is not the OS own', async (name) => {
    const w = world();
    w.shells.login.commands[name] = {
      paths: [join(w.home, '.local/bin', name)],
    };
    expect(await verify(w.ctx)).toBe(1);
    expect(failures(w)).toMatch(new RegExp(`\\[login\\] ${name} resolves to`));
  });

  it('fails an alias over a standard command', async () => {
    const w = world();
    w.shells.interactive.commands.ls = {
      kind: 'alias',
      paths: ['/usr/bin/ls'],
    };
    expect(await verify(w.ctx)).toBe(1);
    expect(failures(w)).toMatch(/ls is an alias/);
  });

  it('takes a standard command as the OS own wherever the OS points it', async () => {
    const w = world();
    // Ubuntu 26.04: /usr/bin/ls links to uutils.
    w.shells.login.commands.ls = { paths: ['/bin/ls', '/usr/bin/ls'] };
    expect(await verify(w.ctx)).toBe(0);
  });

  it('fails an interactive shell that writes errors at startup', async () => {
    const w = world();
    w.shells.interactive.stderr = 'zsh: command not found: atuin\n';
    expect(await verify(w.ctx)).toBe(1);
    expect(failures(w)).toMatch(
      /interactive zsh writes to stderr at startup[\s\S]*command not found: atuin/,
    );
  });

  it('does not count stderr of the login and non-interactive shells as startup errors', async () => {
    const w = world();
    w.shells.login.stderr = 'noise';
    expect(await verify(w.ctx)).toBe(0);
  });

  it('fails every shell when zsh cannot start', async () => {
    const w = world();
    for (const shell of Object.values(w.shells)) shell.code = 127;
    expect(await verify(w.ctx)).toBe(1);
    expect(failures(w)).toMatch(/\[interactive\] zsh cannot start/);
    expect(failures(w)).toMatch(/\[non-interactive\] zsh cannot start/);
  });

  it('gives the interactive shell a terminal through script, on Linux and macOS', async () => {
    const linux = world();
    await verify(linux.ctx);
    const [, command] = linux.ctx.calls.find((c) => c.command === 'script')
      ?.args ?? [''];
    expect(linux.ctx.calls.find((c) => c.command === 'script')?.args).toEqual([
      '-qec',
      expect.stringMatching(
        /^'\/bin\/zsh' '-ic' '.*' 'probe' .* 2>'.*stderr'$/s,
      ),
      '/dev/null',
    ]);
    expect(command).toContain("'node'");

    const mac = world();
    mac.ctx.platform = platformAt(mac.home, { os: 'macos' });
    await verify(mac.ctx);
    const args = mac.ctx.calls.find((c) => c.command === 'script')?.args;
    expect(args?.slice(0, 4)).toEqual(['-q', '/dev/null', '/bin/sh', '-c']);
    expect(args?.[4]).toMatch(/^'\/bin\/zsh' '-ic'/);
    const zsh = mac.ctx.calls.find((c) => c.command === '/bin/zsh');
    expect(zsh?.env?.PATH).toBe('/usr/bin:/bin:/usr/sbin:/sbin');
  });

  it('runs the shells with the OS base PATH, as sshd hands it', async () => {
    const w = world();
    await verify(w.ctx);
    const shells = w.ctx.calls.filter((call) =>
      ['script', '/bin/zsh'].includes(call.command),
    );
    expect(shells.map((call) => call.command)).toEqual([
      'script',
      '/bin/zsh',
      '/bin/zsh',
    ]);
    expect(shells.slice(1).map((call) => call.args[0])).toEqual(['-lc', '-c']);
    for (const call of shells) {
      expect(call.env?.PATH).toBe(
        '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
      );
      expect(call.cwd).toBe(w.home);
    }
  });

  it('expects a command a dotfile links into ~/.local/bin', async () => {
    const w = world();
    const source = join(w.home, '.config/mise/dotfiles/bat');
    touchExecutable(source);
    w.status.json = {
      dotfiles: {
        files: [
          { target: '~/.local/bin/bat', source: `${source}`, mode: 'symlink' },
          { target: '~/.config/git/config', source: 'x', mode: 'symlink' },
        ],
      },
    };
    expect(await verify(w.ctx)).toBe(1);
    expect(failures(w)).toMatch(/\[login\] bat does not resolve/);
    for (const shell of Object.values(w.shells)) {
      shell.commands.bat = { paths: [join(w.home, '.local/bin/bat')] };
    }
    symlinkSync(source, join(w.home, '.local/bin/bat'));
    expect(await verify(w.ctx)).toBe(0);
  });

  it('warns, without failing, of a second copy of a declared tool on PATH', async () => {
    const w = world();
    const other = join(w.home, '.cargo/bin/node');
    touchExecutable(other);
    w.shells.login.commands.node = {
      paths: [join(w.nodeBin, 'node'), other, '/usr/bin/node'],
    };
    expect(await verify(w.ctx)).toBe(0);
    expect(warnings(w)).toMatch(
      /\[login\] another node behind the declared one/,
    );
    expect(warnings(w)).toContain(other);
    expect(warnings(w)).not.toContain('/usr/bin/node');
  });

  it('warns of a second mise activate outside mise managed blocks only', async () => {
    const w = world();
    writeFileSync(
      join(w.home, '.zshrc'),
      [
        '# >>> mise:activate >>>',
        'eval "$(mise activate zsh)"',
        '# <<< mise:activate <<<',
        '# eval "$(mise activate zsh)"',
        'eval "$(mise activate zsh)"',
      ].join('\n'),
    );
    expect(await verify(w.ctx)).toBe(0);
    expect(warnings(w)).toMatch(/~\/\.zshrc:5 activates mise a second time/);
    expect(warnings(w).split('\n')).toHaveLength(1);
  });

  describe('the nvidia layer', () => {
    const DRIVER = 'nvidia-driver-580';

    /** A host with the layer on; `installed` is the driver package's version, absent when not installed. */
    function gpuHost(recommended: string[], installed?: string): World {
      const w = world();
      saveHost(w.home, { layers: ['nvidia'] });
      w.other['ubuntu-drivers list --recommended'] = {
        stdout: recommended.join('\n'),
      };
      for (const name of recommended) {
        w.other[`dpkg-query -W -f=\${db:Status-Abbrev} ${name}`] = {
          stdout: installed ? 'ii ' : '',
        };
        w.other[`dpkg-query -W -f=\${Version} ${name}`] = {
          stdout: installed ?? '',
        };
      }
      return w;
    }

    /** The file the kernel reports the loaded module in, absent when none is loaded. */
    function loaded(w: World, version?: string): string {
      const path = join(w.home, 'nvidia-version');
      if (version) {
        writeFileSync(
          path,
          `NVRM version: NVIDIA UNIX Open Kernel Module for x86_64  ${version}  Release Build\n`,
        );
      }
      return path;
    }

    it('passes when the loaded module is the installed driver', async () => {
      const w = gpuHost([DRIVER], '580.82.07-0ubuntu1');
      expect(await verify(w.ctx, { nvidiaProc: loaded(w, '580.82.07') })).toBe(
        0,
      );
    });

    it('fails when the loaded module is an older version than the installed driver', async () => {
      const w = gpuHost([DRIVER], '580.95.05-0ubuntu1');
      expect(await verify(w.ctx, { nvidiaProc: loaded(w, '580.82.07') })).toBe(
        1,
      );
      expect(failures(w)).toMatch(
        /loaded NVIDIA module is 580\.82\.07, nvidia-driver-580 is 580\.95\.05: reboot/,
      );
    });

    it('fails when no module is loaded', async () => {
      const w = gpuHost([DRIVER], '580.82.07-0ubuntu1');
      expect(await verify(w.ctx, { nvidiaProc: loaded(w) })).toBe(1);
      expect(failures(w)).toMatch(/no NVIDIA kernel module is loaded/);
    });

    it('fails when the recommended driver is not installed', async () => {
      const w = gpuHost([DRIVER]);
      expect(await verify(w.ctx, { nvidiaProc: loaded(w, '580.82.07') })).toBe(
        1,
      );
      expect(failures(w)).toMatch(
        /recommends nvidia-driver-580 for this host's hardware, and it is not installed/,
      );
    });

    it('fails when Ubuntu recommends no driver', async () => {
      const w = gpuHost([]);
      expect(await verify(w.ctx)).toBe(1);
      expect(failures(w)).toMatch(/recommends no NVIDIA driver/);
    });

    it('is not checked when the layer is off', async () => {
      const w = world();
      expect(await verify(w.ctx)).toBe(0);
      expect(w.ctx.calls.some((c) => c.command === 'ubuntu-drivers')).toBe(
        false,
      );
    });
  });

  describe('--json', () => {
    it('prints one object: ok, the commands checked, failures and warnings', async () => {
      const w = world();
      w.shells.login.commands.node = { paths: ['/usr/local/bin/node'] };
      expect(await verify(w.ctx, { json: true })).toBe(1);
      expect(w.ctx.logs).toHaveLength(1);
      const report = JSON.parse(w.ctx.logs[0] ?? '');
      expect(report).toMatchObject({ ok: false, commands: 12, warnings: [] });
      expect(report.failures).toEqual([
        {
          check: 'resolution',
          message: expect.stringMatching(/^\[login\] node resolves to/),
        },
      ]);
    });

    it('says ok when every check passes', async () => {
      const w = world();
      expect(await verify(w.ctx, { json: true })).toBe(0);
      expect(JSON.parse(w.ctx.logs[0] ?? '')).toEqual({
        ok: true,
        commands: 12,
        failures: [],
        warnings: [],
      });
    });
  });
});

describe('the lines mise reports as differing', () => {
  it('keeps the entries that differ, not the applied or skipped ones', () => {
    const output = [
      'packages  apt:cowsay         missing',
      'packages  apt:dash           0.5   installed',
      'packages  brew:ripgrep       skipped (only available on arm64 macos)',
      'Last applied 1h ago by lex with mise 2026.12.1, no resource counts',
    ].join('\n');
    expect(differingLines(output)).toEqual([
      'packages  apt:cowsay         missing',
    ]);
  });
});
