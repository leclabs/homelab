import type { Context } from './context';

/** The acceptance check, to be built; until then it passes and says so. */
export function verify(ctx: Context): number {
  ctx.log('fleet verify: not yet implemented');
  return 0;
}
