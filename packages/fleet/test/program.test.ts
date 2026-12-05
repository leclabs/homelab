import { describe, expect, it, vi } from 'vitest';
import { saveHost } from '../src/host';
import { buildProgram } from '../src/program';
import { tempHome, testContext } from './helpers';

async function run(home: string, ...argv: string[]) {
  const ctx = testContext(home);
  const codes: number[] = [];
  const program = buildProgram(
    async () => ctx,
    (code) => codes.push(code),
  );
  await program.parseAsync(['node', 'fleet', ...argv]);
  return { ctx, codes };
}

describe('the fleet command', () => {
  it('verify is a stub: it says it is not implemented and exits 0', async () => {
    const { ctx, codes } = await run(tempHome(), 'verify');
    expect(ctx.logs).toEqual(['fleet verify: not yet implemented']);
    expect(codes).toEqual([0]);
  });

  it('config set then get round-trips a value', async () => {
    const home = tempHome();
    await run(home, 'config', 'set', 'icon', '🔥');
    const { ctx, codes } = await run(home, 'config', 'get', 'icon');
    expect(ctx.logs).toEqual(['🔥']);
    expect(codes).toEqual([0]);
  });

  it('config get of a key that is not set exits 1', async () => {
    const { codes } = await run(tempHome(), 'config', 'get', 'icon');
    expect(codes).toEqual([1]);
  });

  it('config set without a value removes the key', async () => {
    const home = tempHome();
    saveHost(home, { icon: '🔥' });
    await run(home, 'config', 'set', 'icon');
    const { codes } = await run(home, 'config', 'get', 'icon');
    expect(codes).toEqual([1]);
  });

  it('init takes a flag for each value', async () => {
    const home = tempHome();
    const { ctx } = await run(
      home,
      'init',
      '--icon',
      '🔥',
      '--wallpaper',
      '/tmp/a.jpg',
      '--layers',
      'docker',
    );
    expect(ctx.logs[0]).toMatch(/wrote .*host\.toml/);
    const { ctx: shown } = await run(home, 'config', 'get', 'layers');
    expect(shown.logs).toEqual(['docker']);
  });

  it('lists the commands the decision names', () => {
    const program = buildProgram(async () => testContext(tempHome()), vi.fn());
    expect(program.commands.map((command) => command.name()).sort()).toEqual([
      'apply',
      'config',
      'init',
      'update',
      'verify',
    ]);
    const apply = program.commands.find(
      (command) => command.name() === 'apply',
    );
    expect(apply?.options.map((option) => option.long)).toEqual(
      expect.arrayContaining(['--machine', '--dry-run']),
    );
  });
});
