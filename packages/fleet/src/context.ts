import {
  accessSync,
  constants,
  readdirSync,
  readFileSync,
  realpathSync,
} from 'node:fs';
import { delimiter, join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { type Exec, nodeExec } from './exec';
import { miseEnv } from './mise';
import { type Platform, resolvePlatform } from './platform';

export interface Prompter {
  /** Asks one question and answers the line typed, empty when only Enter is pressed. */
  ask(question: string): Promise<string>;
}

/** What a command needs of the world, so a test can stand in for it. */
export interface Context {
  platform: Platform;
  env: NodeJS.ProcessEnv;
  exec: Exec;
  fetch: typeof fetch;
  log(message: string): void;
  warn(message: string): void;
  /** Present only where a person can answer. */
  prompter?: Prompter;
  /** Whether an NVIDIA GPU is present. */
  detectNvidia(): boolean;
  /** Whether a program is on the PATH a run uses. */
  hasCommand(command: string): boolean;
  /** The node and the script this process runs, so fleet can run itself again under sudo. */
  self: { node: string; script: string };
}

/** An NVIDIA display controller on the PCI bus (vendor 0x10de, class 0x03xxxx). */
export function pciHasNvidia(root = '/sys/bus/pci/devices'): boolean {
  try {
    return readdirSync(root).some((device) => {
      const read = (name: string) =>
        readFileSync(`${root}/${device}/${name}`, 'utf8').trim();
      return read('vendor') === '0x10de' && read('class').startsWith('0x03');
    });
  } catch {
    return false;
  }
}

function onPath(command: string, env: NodeJS.ProcessEnv): boolean {
  return (env.PATH ?? '').split(delimiter).some((dir) => {
    try {
      accessSync(join(dir, command), constants.X_OK);
      return true;
    } catch {
      return false;
    }
  });
}

function terminalPrompter(): Prompter {
  return {
    async ask(question) {
      const rl = createInterface({
        input: process.stdin,
        output: process.stdout,
      });
      try {
        return (await rl.question(question)).trim();
      } finally {
        rl.close();
      }
    },
  };
}

export async function systemContext(): Promise<Context> {
  const env = process.env;
  const platform = await resolvePlatform(env, nodeExec);
  return {
    platform,
    env,
    exec: nodeExec,
    fetch,
    log: (message) => console.log(message),
    warn: (message) => console.error(message),
    prompter: process.stdin.isTTY ? terminalPrompter() : undefined,
    detectNvidia: () => pciHasNvidia(),
    hasCommand: (command) => onPath(command, miseEnv('user', platform, env)),
    self: {
      node: process.execPath,
      script: realpathSync(process.argv[1] ?? ''),
    },
  };
}
