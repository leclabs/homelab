import {
  constants,
  accessSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import type { Context } from './context';
import type { ExecResult } from './exec';
import { loadHost } from './host';
import { locateMise, miseEnv } from './mise';

export interface Finding {
  /** The check that found it: bootstrap, resolution, shell, gpu or startup. */
  check: string;
  message: string;
}

export interface Report {
  /** The commands whose resolution was checked. */
  commands: number;
  failures: Finding[];
  warnings: Finding[];
}

export interface VerifyOptions {
  /** Print one JSON object instead of lines. */
  json?: boolean;
  /** Where the kernel reports the loaded NVIDIA module. */
  nvidiaProc?: string;
}

/**
 * Standard commands whose GNU and BSD versions read their flags differently.
 * They run the OS's own program on every host: no alias or PATH entry may put
 * another program under these names (GNU's `stat -f` is not BSD's).
 */
export const STANDARD = [
  'awk',
  'cat',
  'date',
  'grep',
  'ls',
  'sed',
  'stat',
  'top',
] as const;

/** Where the OS keeps the standard commands. */
const OS_COPIES = ['/usr/bin', '/bin'];
/** Directories the OS owns: copies there sit behind the declared one and stay. */
const OS_DIRS = [
  '/usr/bin',
  '/bin',
  '/usr/sbin',
  '/sbin',
  '/usr/libexec',
  '/System',
];
/** What sshd hands a shell before any startup file runs. */
const BASE_PATH = {
  linux: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
  macos: '/usr/bin:/bin:/usr/sbin:/sbin',
} as const;
/** The vendors' own installers (the bootstrap task) put these under ~/.local. */
const VENDOR_COMMANDS = ['claude', 'omp'];
/**
 * Ubuntu ships these two programs under other names; the linux layer links them
 * under their upstream names in ~/.local/bin, so the upstream name is declared
 * too, resolving to the Ubuntu program.
 */
const UPSTREAM_NAMES: Record<string, string> = {
  batcat: 'bat',
  fdfind: 'fd',
};
const STARTUP_FILES = [
  '.zshenv',
  '.zprofile',
  '.zshrc',
  '.zlogin',
  '.bashrc',
  '.bash_profile',
  '.profile',
];
const SHELLS = [
  { mode: 'interactive', flag: '-ic' },
  { mode: 'login', flag: '-lc' },
  { mode: 'non-interactive', flag: '-c' },
] as const;

/** What `mise bootstrap status --json` reports of what the check reads. */
interface BootstrapStatus {
  packages?: Record<string, { packages?: { package: string }[] }>;
  dotfiles?: { files?: { target?: string; source: string; mode?: string }[] };
}

function real(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

function within(path: string, dir: string): boolean {
  return path === dir || path.startsWith(dir.endsWith(sep) ? dir : dir + sep);
}

function isExecutableFile(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function executables(dir: string): string[] {
  try {
    return readdirSync(dir).filter((name) => isExecutableFile(join(dir, name)));
  } catch {
    return [];
  }
}

/**
 * The lines of `mise bootstrap status` that report drift. A skipped entry is a
 * host that cannot take it, which mise says so of: no snap or systemd user
 * manager in a container, no brew formulae on an Intel Mac (the macos-x64 layer
 * declares their replacements as tools, which resolution checks).
 */
export function differingLines(stdout: string): string[] {
  return stdout
    .split('\n')
    .filter((line) => !/^(Last applied|mise )/.test(line))
    .filter((line) => !/\sskipped\b/.test(line))
    .filter((line) => /missing|differs|mismatch|unknown|not /.test(line));
}

async function checkBootstrap(
  ctx: Context,
  mise: string,
  report: Report,
): Promise<BootstrapStatus> {
  const env = miseEnv('user', ctx.platform, ctx.env);
  const opts = { env, cwd: ctx.platform.account.home };
  const missing = await ctx.exec(
    mise,
    ['bootstrap', 'status', '--missing'],
    opts,
  );
  if (missing.code !== 0) {
    const lines = differingLines(missing.stdout);
    const fallback = (missing.stderr.trim() || missing.stdout.trim()).split(
      '\n',
    );
    // A non-zero exit that names no drift and only skips is the host's own
    // limits; one that names nothing at all is mise's own error.
    const named =
      lines.length > 0 || /\sskipped\b/.test(missing.stdout) ? lines : fallback;
    if (named.length > 0) {
      report.failures.push({
        check: 'bootstrap',
        message: `mise bootstrap status --missing:\n${named
          .map((line) => `      ${line}`)
          .join('\n')}`,
      });
    }
  }
  const json = await ctx.exec(mise, ['bootstrap', 'status', '--json'], opts);
  try {
    return JSON.parse(json.stdout) as BootstrapStatus;
  } catch {
    report.failures.push({
      check: 'bootstrap',
      message: 'mise bootstrap status --json did not print JSON',
    });
    return {};
  }
}

/** Each command a declared package or tool provides, with the realpaths that may provide it. */
async function expectedCommands(
  ctx: Context,
  mise: string,
  status: BootstrapStatus,
): Promise<Map<string, Set<string>>> {
  const { home } = ctx.platform.account;
  const expect = new Map<string, Set<string>>();
  const add = (command: string, prefix: string) => {
    const prefixes = expect.get(command) ?? new Set<string>();
    prefixes.add(real(prefix));
    expect.set(command, prefixes);
  };

  const packages = status.packages ?? {};
  for (const { package: name } of packages.brew?.packages ?? []) {
    const opt = join('/opt/homebrew/opt', name);
    for (const command of executables(join(opt, 'bin'))) add(command, opt);
  }
  for (const { package: name } of packages.apt?.packages ?? []) {
    const listing = await ctx.exec('dpkg', ['-L', name]);
    for (const path of listing.stdout.split('\n')) {
      if (!/^\/(usr\/)?s?bin\/[^/]+$/.test(path) || !isExecutableFile(path))
        continue;
      const command = path.slice(path.lastIndexOf('/') + 1);
      add(command, path);
      const upstream = UPSTREAM_NAMES[command];
      if (upstream) add(upstream, path);
    }
  }
  for (const entry of status.dotfiles?.files ?? []) {
    const target = (entry.target ?? '').replace(/^~(?=\/)/, home);
    const source = entry.source.replace(/^~(?=\/)/, home);
    if (entry.mode === 'symlink' && target.startsWith(`${home}/.local/bin/`)) {
      add(target.slice(target.lastIndexOf('/') + 1), source);
    }
  }

  const dataDir = ctx.env.MISE_DATA_DIR ?? join(home, '.local/share/mise');
  const installs = join(dataDir, 'installs');
  const binPaths = await ctx.exec(mise, ['bin-paths'], {
    env: miseEnv('user', ctx.platform, ctx.env),
    cwd: home,
  });
  for (const dir of binPaths.stdout.split(/\s+/).filter(Boolean)) {
    // A tool's bin dir can live outside mise's installs: rust's is
    // $CARGO_HOME/bin, whose rustup proxies all resolve to rustup there.
    const tool = within(dir, installs)
      ? join(installs, dir.slice(installs.length + 1).split(sep)[0] ?? '')
      : real(dir);
    for (const command of executables(dir)) add(command, tool);
  }
  for (const command of VENDOR_COMMANDS) add(command, join(home, '.local'));
  for (const command of STANDARD) expect.set(command, new Set(OS_COPIES));
  return expect;
}

/** The commands' kind and every path PATH offers for them, in one shell. */
const PROBE = `
for c in "$@"; do
  printf '@@kind\\t%s\\t%s\\n' "$c" "$(whence -w -- $c | cut -d' ' -f2)"
  whence -ap -- $c | while IFS= read -r p; do printf '@@path\\t%s\\t%s\\n' "$c" "$p"; done
done
`;

interface Probed {
  kind: string;
  paths: string[];
}

/** One shell word, quoted for sh. */
function shellQuote(word: string): string {
  return `'${word.replaceAll("'", "'\\''")}'`;
}

/**
 * Runs the shell, giving an interactive one a terminal on stdin and stdout as
 * it has at a real prompt: without one zsh cannot set its line editor option
 * and the hooks of starship and atuin complain. `script` supplies the
 * terminal, so the shell's stderr goes to a file instead of the terminal's one
 * stream.
 */
async function runShell(
  ctx: Context,
  flag: string,
  argv: string[],
  options: { env: NodeJS.ProcessEnv; cwd: string },
): Promise<{ result: ExecResult; stderr: string }> {
  if (flag !== '-ic') {
    const result = await ctx.exec('/bin/zsh', argv, options);
    return { result, stderr: result.stderr.trim() };
  }
  const dir = mkdtempSync(join(tmpdir(), 'fleet-verify-'));
  const stderrFile = join(dir, 'stderr');
  try {
    const line = `${['/bin/zsh', ...argv].map(shellQuote).join(' ')} 2>${shellQuote(stderrFile)}`;
    const args =
      ctx.platform.os === 'macos'
        ? ['-q', '/dev/null', '/bin/sh', '-c', line]
        : ['-qec', line, '/dev/null'];
    const result = await ctx.exec('script', args, options);
    let stderr = '';
    try {
      stderr = readFileSync(stderrFile, 'utf8').trim();
    } catch {}
    return { result, stderr };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function probe(
  ctx: Context,
  flag: string,
  commands: string[],
): Promise<{ found: Map<string, Probed>; stderr: string; started: boolean }> {
  const { home, user } = ctx.platform.account;
  const env: NodeJS.ProcessEnv = {
    HOME: home,
    USER: user,
    SHELL: '/bin/zsh',
    TERM: 'xterm-256color',
    PATH: BASE_PATH[ctx.platform.os],
    LANG: ctx.env.LANG ?? 'en_US.UTF-8',
  };
  const { result, stderr } = await runShell(
    ctx,
    flag,
    [flag, PROBE, 'probe', ...commands],
    { env, cwd: home },
  );
  const found = new Map<string, Probed>();
  // A terminal ends each line with \r\n.
  for (const line of result.stdout.replaceAll('\r', '').split('\n')) {
    const match = /@@(kind|path)\t([^\t]*)\t(.*)$/.exec(line);
    if (!match) continue;
    const [, tag, command = '', value = ''] = match;
    const entry = found.get(command) ?? { kind: 'none', paths: [] };
    if (tag === 'kind') entry.kind = value;
    else entry.paths.push(value);
    found.set(command, entry);
  }
  return { found, stderr, started: result.code !== 127 };
}

async function checkResolution(
  ctx: Context,
  mise: string,
  expect: Map<string, Set<string>>,
  report: Report,
): Promise<void> {
  const { home } = ctx.platform.account;
  const shims = join(
    ctx.env.MISE_DATA_DIR ?? join(home, '.local/share/mise'),
    'shims',
  );
  const commands = [...expect.keys()].sort();
  const standard = new Set<string>(STANDARD);
  const whichCache = new Map<string, string | undefined>();
  const miseWhich = async (command: string) => {
    if (!whichCache.has(command)) {
      const which = await ctx.exec(mise, ['which', command], {
        env: miseEnv('user', ctx.platform, ctx.env),
        cwd: home,
      });
      whichCache.set(
        command,
        which.code === 0 ? real(which.stdout.trim()) : undefined,
      );
    }
    return whichCache.get(command);
  };

  for (const { mode, flag } of SHELLS) {
    const { found, stderr, started } = await probe(ctx, flag, commands);
    if (!started) {
      report.failures.push({
        check: 'shell',
        message: `[${mode}] zsh cannot start (/bin/zsh, and script for a terminal); the baseline's shell is zsh`,
      });
      continue;
    }
    if (mode === 'interactive' && stderr) {
      report.failures.push({
        check: 'shell',
        message: `interactive zsh writes to stderr at startup:\n      ${stderr.slice(0, 400)}`,
      });
    }
    for (const command of commands) {
      const { kind, paths } = found.get(command) ?? { kind: 'none', paths: [] };
      const prefixes = expect.get(command) ?? new Set<string>();
      const fail = (message: string) =>
        report.failures.push({ check: 'resolution', message });
      if (mode === 'interactive' && (kind === 'alias' || kind === 'function')) {
        fail(
          `[${mode}] ${command} is a${kind === 'alias' ? 'n' : ''} ${kind} hiding the declared command`,
        );
      }
      const first = paths[0];
      if (!first) {
        fail(`[${mode}] ${command} does not resolve`);
        continue;
      }
      // A standard command is the OS's own when PATH finds it in an OS
      // directory, wherever the OS points the name: Ubuntu 26.04's /usr/bin/ls
      // links to uutils under /usr/lib/cargo/bin/coreutils.
      let landed = standard.has(command) ? first : real(first);
      if (!standard.has(command) && within(first, shims)) {
        landed = (await miseWhich(command)) ?? landed;
      }
      if (![...prefixes].some((prefix) => within(landed, prefix))) {
        fail(
          `[${mode}] ${command} resolves to ${first} -> ${landed}, expected ${[...prefixes].sort().join(', ')}`,
        );
        continue;
      }
      for (const other of paths.slice(1)) {
        const target = real(other);
        if (
          within(other, shims) ||
          [...prefixes].some((prefix) => within(target, prefix)) ||
          OS_DIRS.some((dir) => within(other, dir))
        )
          continue;
        report.warnings.push({
          check: 'resolution',
          message: `[${mode}] another ${command} behind the declared one: ${other} -> ${target}`,
        });
      }
    }
  }
}

/** A `mise activate` outside mise's managed blocks is a second one. */
function checkSecondActivation(ctx: Context, report: Report): void {
  const { home } = ctx.platform.account;
  for (const name of STARTUP_FILES) {
    let text: string;
    try {
      text = readFileSync(join(home, name), 'utf8');
    } catch {
      continue;
    }
    let skeleton = new Set<string>();
    try {
      skeleton = new Set(
        readFileSync(join('/etc/skel', name), 'utf8').split('\n'),
      );
    } catch {}
    let inside = false;
    text.split('\n').forEach((line, index) => {
      if (/^# >>> mise:/.test(line)) inside = true;
      else if (/^# <<< mise:/.test(line)) inside = false;
      else if (
        !inside &&
        !line.trimStart().startsWith('#') &&
        !skeleton.has(line) &&
        /\bmise\b.*\bactivate\b/.test(line)
      ) {
        report.warnings.push({
          check: 'startup',
          message: `~/${name}:${index + 1} activates mise a second time, outside its managed block`,
        });
      }
    });
  }
}

/** Where the nvidia layer is on, the installed driver is the loaded module. */
async function checkGpuDriver(
  ctx: Context,
  report: Report,
  procFile: string,
): Promise<void> {
  const fail = (message: string) =>
    report.failures.push({ check: 'gpu', message });
  const recommended = (
    await ctx.exec('ubuntu-drivers', ['list', '--recommended'])
  ).stdout
    .split(/\s+/)
    .filter(Boolean);
  const driver = recommended.find((name) => name.startsWith('nvidia-driver-'));
  if (!driver) {
    fail('the nvidia layer is on, and Ubuntu recommends no NVIDIA driver here');
    return;
  }
  const installed = async (name: string) =>
    (
      await ctx.exec('dpkg-query', ['-W', '-f=${db:Status-Abbrev}', name])
    ).stdout.startsWith('ii');
  for (const name of recommended) {
    if (!(await installed(name))) {
      fail(
        `Ubuntu recommends ${name} for this host's hardware, and it is not installed`,
      );
    }
  }
  if (!(await installed(driver))) return;
  const version = (
    await ctx.exec('dpkg-query', ['-W', '-f=${Version}', driver])
  ).stdout
    .trim()
    .split('-')[0];
  let loaded: string | undefined;
  try {
    loaded = /Kernel Module(?: for \S+)?\s+(\d[\d.]*)/.exec(
      readFileSync(procFile, 'utf8'),
    )?.[1];
  } catch {}
  if (!loaded) {
    fail(
      `no NVIDIA kernel module is loaded; ${driver} ${version} is installed: reboot to load it`,
    );
  } else if (loaded !== version) {
    fail(
      `the loaded NVIDIA module is ${loaded}, ${driver} is ${version}: reboot to load it`,
    );
  }
}

/** Runs every check and reports; nothing here changes the host. */
export async function check(
  ctx: Context,
  options: VerifyOptions = {},
): Promise<Report> {
  const { home } = ctx.platform.account;
  const report: Report = { commands: 0, failures: [], warnings: [] };
  const mise = locateMise(ctx.env, home);
  const status = await checkBootstrap(ctx, mise, report);
  const expect = await expectedCommands(ctx, mise, status);
  report.commands = expect.size;
  await checkResolution(ctx, mise, expect, report);
  checkSecondActivation(ctx, report);
  if (
    ctx.platform.os === 'linux' &&
    loadHost(home).layers?.includes('nvidia')
  ) {
    await checkGpuDriver(
      ctx,
      report,
      options.nvidiaProc ?? '/proc/driver/nvidia/version',
    );
  }
  return report;
}

/**
 * The acceptance check: exit 0 when the host matches the baseline, 1 with each
 * failure named otherwise. Warnings name what to tidy and never fail the run.
 */
export async function verify(
  ctx: Context,
  options: VerifyOptions = {},
): Promise<number> {
  const report = await check(ctx, options);
  const ok = report.failures.length === 0;
  if (options.json) {
    ctx.log(JSON.stringify({ ok, ...report }, null, 2));
  } else {
    for (const { message } of report.warnings) ctx.log(`  ! ${message}`);
    for (const { message } of report.failures) ctx.log(`  ✗ ${message}`);
    ctx.log(
      `${report.commands} commands checked, ${report.failures.length} failures, ${report.warnings.length} warnings`,
    );
  }
  return ok ? 0 : 1;
}
