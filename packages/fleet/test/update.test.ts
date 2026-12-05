import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { update } from '../src/update';
import { tempHome, testContext } from './helpers';

function withMise(
  home: string,
  options: Parameters<typeof testContext>[1] = {},
) {
  const ctx = testContext(home, options);
  const bin = join(home, 'bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, 'mise'), '');
  ctx.env.PATH = bin;
  return ctx;
}

describe('fleet update', () => {
  it('upgrades the fleet package through mise, then mise itself', async () => {
    const home = tempHome();
    const ctx = withMise(home);
    expect(await update(ctx)).toBe(0);
    expect(ctx.calls.map((call) => call.args)).toEqual([
      ['upgrade', 'npm:@leclabs/fleet'],
      ['self-update', '--yes'],
    ]);
  });

  it('stops where the package upgrade fails, so apply does not run on a half update', async () => {
    const home = tempHome();
    const ctx = withMise(home, { answer: () => ({ code: 1 }) });
    expect(await update(ctx)).toBe(1);
    expect(ctx.calls).toHaveLength(1);
  });

  it('warns and carries on when mise cannot update itself', async () => {
    const home = tempHome();
    const ctx = withMise(home, {
      answer: (call) => (call.args[0] === 'self-update' ? { code: 1 } : {}),
    });
    expect(await update(ctx)).toBe(0);
    expect(ctx.warnings.join()).toMatch(/did not update itself/);
  });
});
