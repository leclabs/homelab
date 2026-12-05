import { renderBaseline, renderPreview } from './baseline';
import type { Context } from './context';
import { FleetError } from './exec';
import { loadHost } from './host';
import { bootstrapArgs, locateMise, miseEnv } from './mise';
import { ownedPaths, saveReplaced } from './takeover';
import { applyWallpaper } from './wallpaper';

export interface ApplyOptions {
  /** The machine layer, which needs root; otherwise the user layer. */
  machine?: boolean;
  /** Plan against a temporary config and change nothing. */
  dryRun?: boolean;
  /** Also upgrade what the run installs: tools, or with `machine`, packages. */
  upgrade?: boolean;
}

function requireCommands(ctx: Context, commands: string[]): void {
  const missing = commands.filter((command) => !ctx.hasCommand(command));
  if (missing.length > 0) {
    throw new FleetError(
      `${missing.join(' and ')} not found; install ${missing.length > 1 ? 'them' : 'it'}, or run \`fleet apply --machine\` first, which installs git`,
    );
  }
}

/**
 * Runs the machine layer as root: fleet asks sudo to run this same node and
 * script. sudo's PATH does not hold a mise-installed node, so both are named
 * by path; the root process finds the invoking account through SUDO_USER.
 */
async function elevate(ctx: Context, options: ApplyOptions): Promise<number> {
  const args = [ctx.self.node, ctx.self.script, 'apply', '--machine'];
  if (options.dryRun) args.push('--dry-run');
  if (options.upgrade) args.push('--upgrade');
  const result = await ctx.exec('sudo', args, { env: ctx.env, inherit: true });
  if (result.code === 127) {
    throw new FleetError(
      'sudo not found; run `fleet apply --machine` as root with the fleet command on its PATH',
    );
  }
  return result.code;
}

/**
 * Applies the baseline. The user layer runs as the account itself and needs no
 * root; the machine layer runs as root, which `fleet apply --machine` asks sudo
 * for. Both render the layers into the account's mise config (a dry run, into a
 * temporary one), then hand the matching parts of `mise bootstrap` to mise.
 *
 * The user layer owns the paths its baseline links: it replaces what the user
 * holds there and saves it first (see takeover.ts).
 */
export async function apply(
  ctx: Context,
  options: ApplyOptions = {},
): Promise<number> {
  const { platform } = ctx;
  const scope = options.machine ? 'machine' : 'user';
  if (scope === 'machine' && platform.euid !== 0) return elevate(ctx, options);
  if (scope === 'user' && platform.euid === 0 && ctx.env.SUDO_USER) {
    throw new FleetError(
      'the user layer runs as your own user: run `fleet apply`, and `fleet apply --machine` for the machine layer',
    );
  }

  const host = loadHost(platform.account.home);
  if (scope === 'user') requireCommands(ctx, ['git', 'curl']);
  const mise = locateMise(ctx.env, platform.account.home);

  const preview = options.dryRun ? renderPreview(platform, host) : undefined;
  try {
    const rendered = preview?.rendered ?? renderBaseline(platform, host);
    ctx.log(
      options.dryRun
        ? `baseline: ${rendered.layers.join(', ')} (dry run: nothing written)`
        : `baseline: ${rendered.layers.join(', ')} (${rendered.written.length} files written, ${rendered.removed.length} removed)`,
    );

    if (scope === 'user') {
      const saved = saveReplaced(platform, ownedPaths(platform, host), {
        dryRun: options.dryRun,
      });
      for (const { target, backup } of saved) {
        ctx.log(
          `${options.dryRun ? 'would replace' : 'replaced'} ${target}; ${options.dryRun ? 'would save' : 'saved'} it as ${backup}`,
        );
      }
    }

    const env = miseEnv(scope, platform, ctx.env, preview?.configDir);
    const result = await ctx.exec(
      mise,
      bootstrapArgs(scope, {
        dryRun: options.dryRun,
        upgrade: options.upgrade,
      }),
      { env, inherit: true },
    );
    if (result.code !== 0) return result.code;
  } finally {
    preview?.cleanup();
  }

  if (scope === 'user' && host.wallpaper && !options.dryRun) {
    await applyWallpaper(ctx, host.wallpaper);
  }
  return 0;
}
