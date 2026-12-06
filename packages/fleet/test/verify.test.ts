import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ExecResult } from '../src/exec';
import { saveHost } from '../src/host';
import { drift, STANDARD, verify } from '../src/verify';
import {
  type Call,
  platformAt,
  type TestContext,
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
  status: { json: unknown; code?: number; stderr?: string };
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
      json: {
        packages: {
          apt: { packages: [{ package: 'dash', state: 'installed' }] },
        },
      },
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
    if (call.args.join(' ') === 'bootstrap status --json') {
      return {
        stdout:
          w.status.json === undefined ? '' : JSON.stringify(w.status.json),
        code: w.status.code ?? 0,
        stderr: w.status.stderr ?? '',
      };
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

function brewWorld(runtimeDependencies: string[]) {
  const w = world();
  w.ctx.platform = platformAt(w.home, { os: 'macos', arch: 'arm64' });
  w.status.json = {
    packages: {
      brew: { packages: [{ package: 'launcher', state: 'installed' }] },
    },
  };
  const homebrew = join(w.home, 'homebrew');
  const opt = join(homebrew, 'opt');
  const bin = join(homebrew, 'bin');
  mkdirSync(opt, { recursive: true });
  mkdirSync(bin);

  function install(name: string, dependencies: string[], command?: string) {
    const keg = join('Cellar', name, '1.0');
    const dir = join(homebrew, keg);
    mkdirSync(join(dir, 'bin'), { recursive: true });
    writeFileSync(
      join(dir, 'INSTALL_RECEIPT.json'),
      JSON.stringify({
        runtime_dependencies: dependencies.map((full_name) => ({ full_name })),
      }),
    );
    symlinkSync(join('..', keg), join(opt, name));
    if (command) {
      touchExecutable(join(dir, 'bin', command));
      symlinkSync(join('..', 'opt', name, 'bin', command), join(bin, command));
    }
  }

  install('launcher', ['runtime'], 'launcher');
  install('runtime', runtimeDependencies);
  install('legacy-node', [], 'node');
  for (const shell of Object.values(w.shells)) {
    shell.commands.launcher = { paths: [join(bin, 'launcher')] };
  }
  const nodeCopy = join(bin, 'node');
  w.shells.login.commands.node = { paths: [join(w.nodeBin, 'node'), nodeCopy] };
  return { w, homebrew, nodeCopy };
}

describe('fleet verify', () => {
  it('passes on a host that matches the baseline', async () => {
    const w = world();
    expect(await verify(w.ctx)).toBe(0);
    expect(w.ctx.logs).toEqual(['12 commands checked, 0 failures, 0 warnings']);
  });

  it('reads mise bootstrap status --json against the account, as the user layer', async () => {
    const w = world();
    await verify(w.ctx);
    const call = w.ctx.calls.find((c) => c.args.includes('--json'));
    expect(call?.args).toEqual(['bootstrap', 'status', '--json']);
    expect(call?.env?.MISE_CONFIG_DIR).toBe(join(w.home, '.config/mise'));
    expect(call?.cwd).toBe(w.home);
  });

  it('fails each entry not in an applied state, naming it, and skips skipped ones', async () => {
    const w = world();
    w.status.json = {
      packages: {
        apt: { packages: [{ package: 'dash', state: 'installed' }] },
        snap: {
          packages: [{ package: 'slack', state: 'skipped (snap not found)' }],
        },
      },
      tools: [
        { tool: 'yq', state: 'missing' },
        { tool: 'node', state: 'installed' },
      ],
      repos: [
        {
          path: '/h/.local/share/zsh/fzf-tab',
          state: 'dirty',
          reason: 'local changes',
        },
        { path: '/h/.local/share/zsh/other', state: 'conflict' },
        { path: '/h/.local/share/zsh/ok', state: 'current' },
      ],
    };
    expect(await verify(w.ctx)).toBe(1);
    const out = failures(w);
    expect(out).toMatch(/tools {2}yq {2}missing/);
    expect(out).toMatch(
      /repos {2}\/h\/\.local\/share\/zsh\/fzf-tab {2}dirty \(local changes\)/,
    );
    expect(out).toMatch(/repos {2}\/h\/\.local\/share\/zsh\/other {2}conflict/);
    expect(out).not.toMatch(/slack|dash|node|ok/);
  });

  it('fails a skipped entry beside a dirty and a conflict repo naming both', async () => {
    const w = world();
    w.status.json = {
      packages: {
        snap: { packages: [{ package: 'slack', state: 'skipped' }] },
      },
      repos: [
        { path: '/r/a', state: 'dirty' },
        { path: '/r/b', state: 'conflict' },
      ],
    };
    expect(await verify(w.ctx)).toBe(1);
    expect(failures(w)).toMatch(/\/r\/a {2}dirty/);
    expect(failures(w)).toMatch(/\/r\/b {2}conflict/);
    expect(failures(w)).not.toMatch(/slack/);
  });

  it('fails a dotfile edit that differs, and a planned file action other than noop', async () => {
    const w = world();
    w.status.json = {
      dotfiles: {
        files: [
          {
            target: '~/.config/git/config',
            state: 'differs',
            mode: 'symlink',
            source: 'x',
          },
        ],
        edits: [{ path: '~/.zshenv', edit: 'block:path', state: 'missing' }],
      },
      files: [
        { id: { kind: 'file', name: '/etc/a' }, action: 'noop' },
        {
          id: { kind: 'file', name: '/etc/b' },
          path: '/etc/b',
          action: 'write',
        },
      ],
    };
    expect(await verify(w.ctx)).toBe(1);
    expect(failures(w)).toMatch(
      /dotfiles {2}~\/\.config\/git\/config {2}differs/,
    );
    expect(failures(w)).toMatch(
      /dotfiles {2}~\/\.zshenv {2}missing \(block:path\)/,
    );
    expect(failures(w)).toMatch(/files {2}\/etc\/b {2}action write/);
    expect(failures(w)).not.toMatch(/\/etc\/a/);
  });

  it('takes a unit as applied when its state is the declared one, as mise reports in desired', async () => {
    const w = world();
    w.status.json = {
      systemd: {
        units: [
          { name: 'fleet-update', state: 'inactive', desired: true },
          { name: 'fleet-update-daily', state: 'active', desired: true },
        ],
      },
    };
    expect(await verify(w.ctx)).toBe(0);
    w.status.json = {
      systemd: {
        units: [
          { name: 'fleet-update-daily', state: 'inactive', desired: false },
          { name: 'fleet-update-gone', state: 'active', desired: false },
        ],
      },
    };
    expect(await verify(w.ctx)).toBe(1);
    expect(failures(w)).toMatch(/fleet-update-daily {2}inactive/);
    expect(failures(w)).toMatch(/fleet-update-gone {2}active/);
  });

  it('fails when mise bootstrap status prints no JSON, with what mise said', async () => {
    const w = world();
    w.status = { json: undefined, code: 1, stderr: 'mise ERROR boom' };
    expect(await verify(w.ctx)).toBe(1);
    expect(failures(w)).toMatch(/did not print JSON[\s\S]*boom/);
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

  it("fleet/verify: a declared package's dependency draws no warning", async () => {
    const { w, homebrew } = brewWorld(['legacy-node']);
    expect(await verify(w.ctx, { homebrew })).toBe(0);
    expect(w.ctx.logs).toEqual(['12 commands checked, 0 failures, 0 warnings']);
  });

  it('fleet/verify: a copy the baseline did not bring draws a warning', async () => {
    const { w, homebrew, nodeCopy } = brewWorld([]);
    expect(await verify(w.ctx, { homebrew })).toBe(0);
    expect(w.ctx.logs).toEqual([
      expect.stringContaining(
        `  ! [login] another node behind the declared one: ${nodeCopy} -> `,
      ),
      '12 commands checked, 0 failures, 1 warnings',
    ]);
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

  describe('shell setup outside the managed blocks', () => {
    const rustup = '. "$HOME/.cargo/env"';

    it('warns of a line that loads a tool setup, such as rustup in .profile', async () => {
      const w = world();
      writeFileSync(
        join(w.home, '.profile'),
        ['# mine', 'alias g=git', rustup, 'export PATH="$HOME/bin:$PATH"'].join(
          '\n',
        ),
      );
      expect(await verify(w.ctx)).toBe(0);
      expect(warnings(w)).toContain(
        `~/.profile:3 sets up the shell outside mise's managed blocks: ${rustup}`,
      );
      expect(warnings(w)).toMatch(/~\/\.profile:4 sets up the shell/);
      expect(warnings(w)).not.toMatch(/alias g=git|# mine/);
    });

    it('does not warn of a line inside a managed block', async () => {
      const w = world();
      writeFileSync(
        join(w.home, '.zshenv'),
        [
          '# >>> mise:path >>>',
          'path=("$HOME/.local/bin" $path)',
          '# <<< mise:path <<<',
        ].join('\n'),
      );
      expect(await verify(w.ctx)).toBe(0);
      expect(w.ctx.logs).toEqual([
        '12 commands checked, 0 failures, 0 warnings',
      ]);
    });

    it('does not warn of a line the OS skeleton file has', async () => {
      const w = world();
      const skeleton = join(w.home, 'skel');
      mkdirSync(skeleton);
      const shipped = 'export PATH="$HOME/bin:$PATH"';
      writeFileSync(join(skeleton, '.profile'), `${shipped}\n`);
      writeFileSync(join(w.home, '.profile'), `${shipped}\n${rustup}\n`);
      expect(await verify(w.ctx, { skeleton })).toBe(0);
      expect(warnings(w)).not.toContain(shipped);
      expect(warnings(w)).toMatch(/~\/\.profile:2 /);
    });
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

    it('reports a check that cannot run as a failure on stdout, exit 1', async () => {
      const w = world();
      w.ctx.env.PATH = join(w.home, 'nowhere');
      expect(await verify(w.ctx, { json: true })).toBe(1);
      expect(w.ctx.logs).toHaveLength(1);
      expect(JSON.parse(w.ctx.logs[0] ?? '')).toEqual({
        ok: false,
        commands: 0,
        failures: [
          {
            check: 'error',
            message: expect.stringMatching(/mise is not installed/),
          },
        ],
        warnings: [],
      });
    });

    it('lets the error through without --json, for the command to print', async () => {
      const w = world();
      w.ctx.env.PATH = join(w.home, 'nowhere');
      await expect(verify(w.ctx)).rejects.toThrow(/mise is not installed/);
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

describe('drift in a status report', () => {
  it('is empty for entries in an applied state', () => {
    expect(
      drift({
        tools: [{ tool: 'a', state: 'installed' }],
        login_shell: { state: 'set' },
        repos: [{ path: '/r', state: 'current' }],
        files: [{ id: { name: '/f' }, action: 'noop' }],
        last_applied: { schema: 1 },
      }),
    ).toEqual([]);
  });
});
