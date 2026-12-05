import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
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
  it('--version prints the package version', async () => {
    const home = tempHome();
    const out: string[] = [];
    const program = buildProgram(
      async () => testContext(home),
      () => {},
    ).configureOutput({ writeOut: (text) => out.push(text) });
    await expect(
      program.parseAsync(['node', 'fleet', '--version']),
    ).rejects.toMatchObject({ code: 'commander.version' });
    expect(out.join().trim()).toBe(
      JSON.parse(readFileSync(join(__dirname, '../package.json'), 'utf8'))
        .version,
    );
  });

  it('verify exits 1 and prints a JSON report naming what does not match', async () => {
    const home = tempHome();
    const bin = join(home, 'bin');
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, 'mise'), '');
    const ctx = testContext(home, {
      answer: (call) =>
        call.args.includes('--json')
          ? {
              stdout: JSON.stringify({
                tools: [{ tool: 'yq', state: 'missing' }],
              }),
            }
          : {},
    });
    ctx.env.PATH = bin;
    const codes: number[] = [];
    await buildProgram(
      async () => ctx,
      (code) => codes.push(code),
    ).parseAsync(['node', 'fleet', 'verify', '--json']);
    expect(codes).toEqual([1]);
    const report = JSON.parse(ctx.logs[0] ?? '');
    expect(report.ok).toBe(false);
    expect(JSON.stringify(report.failures)).toContain('yq');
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
    const verify = program.commands.find(
      (command) => command.name() === 'verify',
    );
    expect(verify?.options.map((option) => option.long)).toEqual(['--json']);
  });
});
