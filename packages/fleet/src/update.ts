import type { Context } from './context';
import { locateMise, miseEnv } from './mise';

export const FLEET_TOOL = 'npm:@leclabs/fleet';

/**
 * Upgrades the fleet package through mise, then mise itself. A mise that cannot
 * update itself (installed by a package manager) is a warning: the baseline
 * still applies with the mise at hand.
 */
export async function update(ctx: Context): Promise<number> {
  const mise = locateMise(ctx.env, ctx.platform.account.home);
  const env = miseEnv('user', ctx.platform, ctx.env);
  const upgraded = await ctx.exec(mise, ['upgrade', FLEET_TOOL], {
    env,
    inherit: true,
  });
  if (upgraded.code !== 0) return upgraded.code;
  const selfUpdated = await ctx.exec(mise, ['self-update', '--yes'], {
    env,
    inherit: true,
  });
  if (selfUpdated.code !== 0)
    ctx.warn('mise did not update itself; continuing with the mise installed');
  return 0;
}
