import { spawn } from 'node:child_process';

export interface ExecResult {
  code: number;
  stdout: string;
  stderr: string;
}

export interface ExecOptions {
  env?: NodeJS.ProcessEnv;
  /** The directory the program starts in; this process's own by default. */
  cwd?: string;
  /** Share this process's terminal with the child instead of capturing it. */
  inherit?: boolean;
}

/** Runs a program; a program that cannot start answers code 127. */
export type Exec = (
  command: string,
  args: string[],
  options?: ExecOptions,
) => Promise<ExecResult>;

export const nodeExec: Exec = (command, args, options = {}) =>
  new Promise((resolve) => {
    const child = spawn(command, args, {
      env: options.env ?? process.env,
      cwd: options.cwd,
      stdio: options.inherit ? 'inherit' : ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr?.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('error', (error) =>
      resolve({ code: 127, stdout, stderr: `${stderr}${error.message}\n` }),
    );
    child.on('close', (code) => resolve({ code: code ?? 1, stdout, stderr }));
  });

/** A failure the person running the command can act on. */
export class FleetError extends Error {}
