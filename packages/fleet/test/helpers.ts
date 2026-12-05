import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { afterEach } from 'vitest';
import type { Context } from '../src/context';
import type { Exec, ExecResult } from '../src/exec';
import type { Account, Arch, Os, Platform } from '../src/platform';

const homes: string[] = [];

afterEach(() => {
  for (const home of homes.splice(0))
    rmSync(home, { recursive: true, force: true });
});

/** A temporary HOME, removed after the test. */
export function tempHome(): string {
  const home = mkdtempSync(join(tmpdir(), 'fleet-test-'));
  homes.push(home);
  return home;
}

export function platformAt(
  home: string,
  over: {
    os?: Os;
    arch?: Arch;
    euid?: number;
    user?: string;
    group?: string;
  } = {},
): Platform {
  const info = userInfo();
  const account: Account = {
    user: over.user ?? 'tester',
    group: over.group ?? 'tester',
    home,
    uid: info.uid,
    gid: info.gid,
  };
  return {
    os: over.os ?? 'linux',
    arch: over.arch ?? 'x64',
    euid: over.euid ?? 1000,
    account,
  };
}

export interface Call {
  command: string;
  args: string[];
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  inherit?: boolean;
}

export interface TestContext extends Context {
  calls: Call[];
  logs: string[];
  warnings: string[];
}

/** A context whose programs are recorded and answered by `answer`, 0 by default. */
export function testContext(
  home: string,
  over: Partial<Context> & {
    answer?: (call: Call) => Partial<ExecResult>;
    platform?: Platform;
  } = {},
): TestContext {
  const calls: Call[] = [];
  const logs: string[] = [];
  const warnings: string[] = [];
  const { answer, ...rest } = over;
  const exec: Exec = async (command, args, options) => {
    const call = {
      command,
      args,
      env: options?.env,
      cwd: options?.cwd,
      inherit: options?.inherit,
    };
    calls.push(call);
    return { code: 0, stdout: '', stderr: '', ...answer?.(call) };
  };
  return {
    platform: platformAt(home),
    env: { PATH: '/usr/bin:/bin' },
    exec,
    fetch: async () => new Response('image bytes'),
    log: (message) => logs.push(message),
    warn: (message) => warnings.push(message),
    detectNvidia: () => false,
    hasCommand: () => true,
    self: { node: '/opt/node/bin/node', script: '/opt/fleet/dist/fleet.js' },
    ...rest,
    calls,
    logs,
    warnings,
  };
}

// biome-ignore lint/suspicious/noExplicitAny: a parsed TOML document is untyped
export type Doc = any;
