import { Command } from 'commander';
import pkg from '../package.json';
import { apply } from './apply';
import { configGet, configSet } from './config';
import type { Context } from './context';
import { init } from './init';
import { update } from './update';
import { verify } from './verify';

/**
 * The command tree over a context, so a test can drive it without a host. Each
 * action reports its exit code through `exit`.
 */
export function buildProgram(
  context: () => Promise<Context>,
  exit: (code: number) => void,
): Command {
  const program = new Command('fleet')
    .description(
      'Applies one opinionated baseline to the host it runs on, with mise bootstrap as its engine.',
    )
    .version(pkg.version)
    .exitOverride()
    .showHelpAfterError();

  program
    .command('init')
    .description('create host.toml, asking only what cannot be detected')
    .option('--icon <emoji>', 'the prompt emoji')
    .option(
      '--wallpaper <path-or-url>',
      'the wallpaper, applied on GNOME and macOS',
    )
    .option('--layers <list>', 'opt-in layers, comma-separated: nvidia, docker')
    .action(async (options) => {
      await init(await context(), options);
      exit(0);
    });

  const config = program
    .command('config')
    .description('read and write host.toml');
  config
    .command('get <key>')
    .description('print the value of a key; exits 1 when it is not set')
    .action(async (key: string) => {
      exit(configGet(await context(), key) ? 0 : 1);
    });
  config
    .command('set <key> [value]')
    .description(
      'set a key; without a value, remove it (layers: a comma-separated list)',
    )
    .action(async (key: string, value: string | undefined) => {
      configSet(await context(), key, value);
      exit(0);
    });

  program
    .command('apply')
    .description(
      'apply the user layer; with --machine, the machine layer (asks sudo)',
    )
    .option('--machine', 'apply the parts that need root')
    .option('--dry-run', 'show what would change; writes nothing')
    .option(
      '--upgrade',
      'also upgrade installed tools, or with --machine, packages',
    )
    .action(async (options) => {
      exit(await apply(await context(), options));
    });

  program
    .command('update')
    .description('upgrade fleet through mise, then mise itself')
    .action(async () => {
      exit(await update(await context()));
    });

  program
    .command('verify')
    .description(
      'check that the host matches the baseline; exits 1 naming each failure',
    )
    .option('--json', 'print the report as JSON')
    .action(async (options) => {
      exit(await verify(await context(), options));
    });

  return program;
}
