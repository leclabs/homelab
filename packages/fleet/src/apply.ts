import { renderBaseline } from './baseline';
import type { Context } from './context';
import { FleetError } from './exec';
import { loadHost } from './host';
import { bootstrapArgs, locateMise, miseEnv } from './mise';
import { applyWallpaper } from './wallpaper';

export interface ApplyOptions {
  /** The machine layer, which needs root; otherwise the user layer. */
  machine?: boolean;
  dryRun?: boolean;
}

function requireCommands(ctx: Context, commands: string[]): void {
  const missing = commands.filter((command) => !ctx.hasCommand(command));
  if (missing.length > 0) {
    throw new FleetError(
      `${missing.join(' and ')} not found; install ${missing.length > 1 ? 'them' : 'it'}, or run \`sudo fleet apply --machine\` first, which installs git`,
    );
  }
}

/**
 * Applies the baseline. The user layer runs as the account itself and needs no
 * root; the machine layer needs root and runs under `sudo`. Both render the
 * layers into the account's mise config first, then hand the matching parts of
 * `mise bootstrap` to mise.
 */
export async function apply(
  ctx: Context,
  options: ApplyOptions = {},
): Promise<number> {
  const { platform } = ctx;
  const scope = options.machine ? 'machine' : 'user';
  if (scope === 'machine' && platform.euid !== 0) {
    throw new FleetError(
      'the machine layer needs root: run `sudo fleet apply --machine`',
    );
  }
  if (scope === 'user' && platform.euid === 0 && ctx.env.SUDO_USER) {
    throw new FleetError(
      'the user layer runs as your own user: run `fleet apply`, and `sudo fleet apply --machine` for the machine layer',
    );
  }

  const host = loadHost(platform.account.home);
  const rendered = renderBaseline(platform, host);
  ctx.log(
    `baseline: ${rendered.layers.join(', ')} (${rendered.written.length} files written, ${rendered.removed.length} removed)`,
  );

  if (scope === 'user') requireCommands(ctx, ['git', 'curl']);
  const mise = locateMise(ctx.env, platform.account.home);
  const env = miseEnv(scope, platform, ctx.env);
  const result = await ctx.exec(
    mise,
    bootstrapArgs(scope, { dryRun: options.dryRun }),
    {
      env,
      inherit: true,
    },
  );
  if (result.code !== 0) return result.code;

  if (scope === 'user' && host.wallpaper && !options.dryRun) {
    await applyWallpaper(ctx, host.wallpaper);
  }
  return 0;
}
