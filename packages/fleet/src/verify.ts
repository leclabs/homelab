import {
  accessSync,
  constants,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import type { Context } from './context';
import type { ExecResult } from './exec';
import { dependencies, HOMEBREW_PREFIX, packageDir } from './homebrew';
import { loadHost } from './host';
import { locateMise, miseEnv } from './mise';

export interface Finding {
  /** The check that found it: bootstrap, resolution, shell, gpu, startup or error. */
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
  /** The OS's own startup files for a new account; /etc/skel by default. */
  skeleton?: string;
  /** Homebrew's prefix, /opt/homebrew by default: where verify finds each package. */
  homebrew?: string;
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

/** The states in which an entry of `mise bootstrap status --json` matches its declaration. */
const APPLIED_STATES = new Set([
  'installed',
  'applied',
  'current',
  'set',
  'present',
  'active',
  'loaded',
  'running',
  'enabled',
]);

/** The keys that name an entry, most specific first. */
const NAME_KEYS = ['package', 'tool', 'target', 'path_raw', 'path', 'name'];
/** Keys that hold a list of entries under a section, not part of the section's name. */
const LIST_KEYS = new Set([
  'packages',
  'files',
  'units',
  'edits',
  'agents',
  'daemons',
  'entries',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function describeEntry(
  section: string,
  entry: Record<string, unknown>,
): string {
  const id = isRecord(entry.id) ? entry.id.name : undefined;
  const name = [...NAME_KEYS.map((key) => entry[key]), id].find(
    (value) => typeof value === 'string',
  );
  const detail = [entry.edit, entry.reason]
    .filter((value) => typeof value === 'string' && value !== '')
    .join(', ');
  const what = entry.state ?? `action ${entry.action}`;
  return `${section}  ${name ?? '?'}  ${what}${detail ? ` (${detail})` : ''}`;
}

/**
 * The entries of a status report that differ from the configuration: every
 * entry whose `state` is not an applied one, and every planned `action` other
 * than a no-op. A skipped entry is a host that cannot take it, which mise says
 * so of: no snap or systemd user manager in a container, no brew formulae on an
 * Intel Mac (the macos-x64 layer declares their replacements as tools, which
 * resolution checks), so it is not drift.
 */
export function drift(status: unknown, path: string[] = []): string[] {
  if (Array.isArray(status)) {
    return status.flatMap((item) => drift(item, path));
  }
  if (!isRecord(status)) return [];
  const section = path
    .filter((key, index) => index === 0 || !LIST_KEYS.has(key))
    .join('.');
  const { state, action } = status;
  if (typeof state === 'string') {
    const word = state.split(/\s/)[0] ?? '';
    // A unit's `desired` says whether its state, active or inactive, is the
    // declared one: a oneshot service that is not started is inactive as declared.
    const unit =
      (word === 'active' || word === 'inactive') &&
      typeof status.desired === 'boolean';
    if (word === 'skipped') return [];
    if (unit ? status.desired : APPLIED_STATES.has(word)) return [];
    return [describeEntry(section, status)];
  }
  if (typeof action === 'string') {
    return action === 'noop' || action === 'skipped'
      ? []
      : [describeEntry(section, status)];
  }
  return Object.entries(status).flatMap(([key, value]) =>
    drift(value, [...path, key]),
  );
}

async function checkBootstrap(
  ctx: Context,
  mise: string,
  report: Report,
): Promise<BootstrapStatus> {
  const result = await ctx.exec(mise, ['bootstrap', 'status', '--json'], {
    env: miseEnv('user', ctx.platform, ctx.env),
    cwd: ctx.platform.account.home,
  });
  let status: unknown;
  try {
    status = JSON.parse(result.stdout);
  } catch {
    report.failures.push({
      check: 'bootstrap',
      message: `mise bootstrap status --json did not print JSON${result.stderr.trim() ? `:\n      ${result.stderr.trim()}` : ''}`,
    });
    return {};
  }
  const lines = drift(status);
  if (lines.length > 0) {
    report.failures.push({
      check: 'bootstrap',
      message: `mise bootstrap status differs from the baseline:\n${lines
        .map((line) => `      ${line}`)
        .join('\n')}`,
    });
  }
  return status as BootstrapStatus;
}

/** Each command a declared package or tool provides, with the realpaths that may provide it. */
async function expectedCommands(
  ctx: Context,
  mise: string,
  status: BootstrapStatus,
  homebrew: string,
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
    const opt = packageDir(homebrew, name);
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

/**
 * Each command resolves to what declares it; a copy behind it is a warning,
 * unless it lies in the OS's directories, mise's shims, or `baselineOwn`, the
 * directories of what a declared package depends on.
 */
async function checkResolution(
  ctx: Context,
  mise: string,
  expect: Map<string, Set<string>>,
  baselineOwn: string[],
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
          baselineOwn.some((dir) => within(target, dir)) ||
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

/**
 * A line outside mise's managed blocks that sets PATH or loads a tool's setup
 * changes which program a command runs; vendor installers write such lines.
 */
const SHELL_SETUP = /\bPATH\b|\bpath\+?=|^\s*(\.|source)\s|\beval\b/;

/**
 * Shell setup outside mise's managed blocks is a warning: a second `mise
 * activate`, and any other line that changes PATH or loads a tool's setup. The
 * comments, the lines of the OS's own skeleton file (`/etc/skel`) and what a
 * user adds without such effect stay unreported.
 */
function checkStartupFiles(
  ctx: Context,
  report: Report,
  skeletonDir: string,
): void {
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
        readFileSync(join(skeletonDir, name), 'utf8').split('\n'),
      );
    } catch {}
    let inside = false;
    text.split('\n').forEach((line, index) => {
      const where = `~/${name}:${index + 1}`;
      if (/^# >>> mise:/.test(line)) inside = true;
      else if (/^# <<< mise:/.test(line)) inside = false;
      else if (
        inside ||
        line.trimStart().startsWith('#') ||
        skeleton.has(line)
      ) {
        return;
      } else if (/\bmise\b.*\bactivate\b/.test(line)) {
        report.warnings.push({
          check: 'startup',
          message: `${where} activates mise a second time, outside its managed block`,
        });
      } else if (SHELL_SETUP.test(line)) {
        report.warnings.push({
          check: 'startup',
          message: `${where} sets up the shell outside mise's managed blocks: ${line.trim()}`,
        });
      }
    });
  }
}

// dpkg-query format fields, not JS templates.
// biome-ignore lint/suspicious/noTemplateCurlyInString: see above
const DPKG_STATUS_FORMAT = '-f=${db:Status-Abbrev}';
// biome-ignore lint/suspicious/noTemplateCurlyInString: see above
const DPKG_VERSION_FORMAT = '-f=${Version}';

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
      await ctx.exec('dpkg-query', ['-W', DPKG_STATUS_FORMAT, name])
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
    await ctx.exec('dpkg-query', ['-W', DPKG_VERSION_FORMAT, driver])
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
  const homebrew = options.homebrew ?? HOMEBREW_PREFIX;
  const expect = await expectedCommands(ctx, mise, status, homebrew);
  report.commands = expect.size;
  const declared = (status.packages?.brew?.packages ?? []).map(
    ({ package: name }) => name,
  );
  const baselineOwn = [...dependencies(homebrew, declared)].map((name) =>
    real(packageDir(homebrew, name)),
  );
  await checkResolution(ctx, mise, expect, baselineOwn, report);
  checkStartupFiles(ctx, report, options.skeleton ?? '/etc/skel');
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
  let report: Report;
  try {
    report = await check(ctx, options);
  } catch (error) {
    // A check that cannot run (mise absent) is still a report with --json.
    if (!options.json) throw error;
    report = {
      commands: 0,
      failures: [
        {
          check: 'error',
          message: error instanceof Error ? error.message : String(error),
        },
      ],
      warnings: [],
    };
  }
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
