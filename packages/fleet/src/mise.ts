import { existsSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { miseConfigDir } from './baseline';
import { FleetError } from './exec';
import type { Platform } from './platform';

export type Scope = 'user' | 'machine';

/**
 * mise bootstrap's parts, split by who may change what they change. mise's own
 * order (`mise bootstrap --help`) is kept inside each scope.
 *
 * The machine scope holds what needs root: accounts and groups, system files,
 * packages (apt and snap, Homebrew's formulae and casks), system services, the
 * firewall, the login shell (which edits /etc/shells), LaunchDaemons and the
 * final hook. The user scope holds what lives in one account's home: package
 * manager plugins, repositories, dotfiles, shell activation, macOS preferences,
 * LaunchAgents, systemd user units, tools, settings and the bootstrap task.
 * `compose` and `ssh` are in neither, on purpose: the baseline declares no
 * Compose project, and no ssh trust (it holds no inventory and no hub).
 */
export const USER_PARTS = [
  'plugins',
  'repos',
  'dotfiles',
  'mise-shell-activate',
  'macos-defaults',
  'macos-launchd-agents',
  'linux-systemd-units',
  'tools',
  'settings',
  'task',
] as const;

export const MACHINE_PARTS = [
  'accounts',
  'files',
  'packages',
  'services',
  'firewall',
  'macos-launchd-daemons',
  'user',
  'final-hook',
] as const;

/** Parts the baseline leaves out of both scopes. */
export const LEFT_OUT_PARTS = ['compose', 'ssh'] as const;

/**
 * Every part `mise bootstrap --only` accepts (`mise bootstrap --only x` lists
 * them, as of mise 2026.12). A part mise adds later is in none of the three
 * lists until someone places it.
 */
export const BOOTSTRAP_PARTS = [
  'plugins',
  'packages',
  'accounts',
  'files',
  'ssh',
  'services',
  'firewall',
  'compose',
  'repos',
  'dotfiles',
  'mise-shell-activate',
  'macos-defaults',
  'settings',
  'macos-launchd-agents',
  'macos-launchd-daemons',
  'linux-systemd-units',
  'user',
  'tools',
  'task',
  'final-hook',
] as const;

/** The package managers a machine run uses; the user run's own managers (flatpak-user) stay out of root's hands. */
const MACHINE_MANAGERS = {
  linux: ['apt', 'snap'],
  macos: ['brew', 'brew-cask'],
} as const;

/**
 * The arguments of `mise bootstrap` for a scope. The user run takes over the
 * paths the baseline links (`--force-dotfiles`; fleet saves what it replaces
 * first). `upgrade` also upgrades what the run installed: tools in the user
 * run, packages in the machine run.
 */
export function bootstrapArgs(
  scope: Scope,
  options: { dryRun?: boolean; upgrade?: boolean } = {},
): string[] {
  const parts = scope === 'user' ? USER_PARTS : MACHINE_PARTS;
  const args = ['bootstrap', '--yes', '--only', parts.join(',')];
  if (scope === 'user') args.push('--force-dotfiles');
  if (options.upgrade) args.push('--upgrade');
  if (options.dryRun) args.push('--dry-run');
  return args;
}

/**
 * The environment of a mise run. Both scopes read the account's mise config
 * directory, whichever user runs mise. The user run never elevates, so a step
 * that needs root fails there instead of asking for a password; the machine run
 * handles only the managers root should drive.
 */
export function miseEnv(
  scope: Scope,
  platform: Platform,
  base: NodeJS.ProcessEnv,
  configDir = miseConfigDir(platform.account.home),
): NodeJS.ProcessEnv {
  const { home } = platform.account;
  // A task that starts under a shell without the fleet's ~/.zshenv would find
  // macOS's own git before Homebrew's, so the PATH is built here.
  const homebrew =
    platform.os === 'macos' ? ['/opt/homebrew/bin', '/opt/homebrew/sbin'] : [];
  const env: NodeJS.ProcessEnv = {
    ...base,
    MISE_CONFIG_DIR: configDir,
    PATH: [join(home, '.local', 'bin'), ...homebrew, base.PATH]
      .filter(Boolean)
      .join(delimiter),
  };
  if (scope === 'user') {
    env.MISE_SYSTEM_PACKAGES_SUDO = 'false';
  } else {
    env.MISE_SYSTEM_PACKAGES_MANAGERS = MACHINE_MANAGERS[platform.os].join(',');
  }
  return env;
}

/** The mise that runs the baseline: on PATH, else where mise.run installs it. */
export function locateMise(
  env: NodeJS.ProcessEnv,
  home: string,
  exists: (path: string) => boolean = existsSync,
): string {
  const candidates = [
    ...(env.PATH ?? '')
      .split(delimiter)
      .filter(Boolean)
      .map((dir) => join(dir, 'mise')),
    join(home, '.local', 'bin', 'mise'),
    '/opt/homebrew/bin/mise',
    '/usr/local/bin/mise',
    '/usr/bin/mise',
  ];
  const found = candidates.find((path) => exists(path));
  if (!found) {
    throw new FleetError(
      'mise is not installed; install it with `curl https://mise.run | sh`',
    );
  }
  return found;
}
