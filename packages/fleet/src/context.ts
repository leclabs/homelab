import { constants, accessSync, readFileSync, readdirSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { type Exec, nodeExec } from './exec';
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
  };
}
