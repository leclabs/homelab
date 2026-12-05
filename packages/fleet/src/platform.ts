import { userInfo } from 'node:os';
import { type Exec, FleetError } from './exec';

export type Os = 'linux' | 'macos';
export type Arch = 'x64' | 'arm64';

/** The account whose home the baseline is applied to. */
export interface Account {
  user: string;
  group: string;
  home: string;
  uid: number;
  gid: number;
}

export interface Platform {
  os: Os;
  arch: Arch;
  /** The effective uid of this process: 0 under sudo. */
  euid: number;
  account: Account;
}

export function detectOsArch(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): { os: Os; arch: Arch } {
  const os =
    platform === 'darwin'
      ? 'macos'
      : platform === 'linux'
        ? 'linux'
        : undefined;
  if (!os) throw new FleetError(`unsupported operating system: ${platform}`);
  if (arch !== 'x64' && arch !== 'arm64') {
    throw new FleetError(`unsupported architecture: ${arch}`);
  }
  return { os, arch };
}

async function run(
  exec: Exec,
  command: string,
  args: string[],
): Promise<string> {
  const result = await exec(command, args);
  if (result.code !== 0) {
    throw new FleetError(
      `${command} ${args.join(' ')} failed: ${result.stderr.trim()}`,
    );
  }
  return result.stdout.trim();
}

/** The account named by `sudo`, looked up in the OS's account database. */
export async function lookupAccount(
  user: string,
  os: Os,
  exec: Exec,
): Promise<Account> {
  let home: string;
  if (os === 'linux') {
    home = (await run(exec, 'getent', ['passwd', user])).split(':')[5] ?? '';
  } else {
    const line = await run(exec, 'dscl', [
      '.',
      '-read',
      `/Users/${user}`,
      'NFSHomeDirectory',
    ]);
    home = line.replace(/^NFSHomeDirectory:\s*/, '');
  }
  if (!home) throw new FleetError(`no home directory for ${user}`);
  return {
    user,
    home,
    group: await run(exec, 'id', ['-gn', user]),
    uid: Number(await run(exec, 'id', ['-u', user])),
    gid: Number(await run(exec, 'id', ['-g', user])),
  };
}

/**
 * The platform this process runs on. Under `sudo` the account is the one that
 * ran sudo; otherwise it is the process's own user, at HOME.
 */
export async function resolvePlatform(
  env: NodeJS.ProcessEnv,
  exec: Exec,
): Promise<Platform> {
  const { os, arch } = detectOsArch();
  const euid = process.geteuid?.() ?? 0;
  const sudoUser = env.SUDO_USER;
  if (euid === 0 && sudoUser && sudoUser !== 'root') {
    return { os, arch, euid, account: await lookupAccount(sudoUser, os, exec) };
  }
  const info = userInfo();
  return {
    os,
    arch,
    euid,
    account: {
      user: info.username,
      group: await run(exec, 'id', ['-gn']),
      home: env.HOME || info.homedir,
      uid: info.uid,
      gid: info.gid,
    },
  };
}
