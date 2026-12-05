import { describe, expect, it } from 'vitest';
import type { Prompter } from '../src/context';
import { loadHost, saveHost } from '../src/host';
import { init } from '../src/init';
import { platformAt, tempHome, testContext } from './helpers';

function prompter(answers: string[]): Prompter & { asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    async ask(question) {
      asked.push(question);
      return answers.shift() ?? '';
    },
  };
}

describe('fleet init', () => {
  it('writes host.toml from its flags without asking anything', async () => {
    const home = tempHome();
    const ask = prompter([]);
    const ctx = testContext(home, { prompter: ask });
    await init(ctx, { icon: '🔥', wallpaper: '~/a.jpg', layers: 'docker' });
    expect(loadHost(home)).toEqual({
      icon: '🔥',
      wallpaper: '~/a.jpg',
      layers: ['docker'],
    });
    expect(ask.asked).toEqual([]);
  });

  it('writes what it can detect, and leaves the rest unset, where nobody can answer', async () => {
    const home = tempHome();
    await init(testContext(home, { detectNvidia: () => true }), {});
    expect(loadHost(home)).toEqual({ layers: ['nvidia'] });
  });

  it('opts out of every layer when nothing is detected and nobody answers', async () => {
    const home = tempHome();
    await init(testContext(home), {});
    expect(loadHost(home)).toEqual({ layers: [] });
  });

  it('asks only what it cannot detect: the icon, the wallpaper and docker, not nvidia', async () => {
    const home = tempHome();
    const ask = prompter(['🏭', 'https://example.com/a.jpg', 'y']);
    await init(
      testContext(home, { prompter: ask, detectNvidia: () => true }),
      {},
    );
    expect(ask.asked).toHaveLength(3);
    expect(ask.asked.join('\n')).not.toMatch(/nvidia/i);
    expect(loadHost(home)).toEqual({
      icon: '🏭',
      wallpaper: 'https://example.com/a.jpg',
      layers: ['nvidia', 'docker'],
    });
  });

  it('asks for a value again when the answer does not validate', async () => {
    const home = tempHome();
    const ctx = testContext(home, {
      prompter: prompter(['abc', '🔥', '', 'n']),
    });
    await init(ctx, {});
    expect(loadHost(home).icon).toBe('🔥');
    expect(ctx.warnings.join('\n')).toMatch(/icon/);
  });

  it('does not ask about a value a flag gave', async () => {
    const home = tempHome();
    const ask = prompter(['', 'n']);
    await init(testContext(home, { prompter: ask }), { icon: '🔥' });
    expect(ask.asked.join('\n')).not.toMatch(/emoji/);
  });

  it('keeps what host.toml already holds and asks nothing it already knows', async () => {
    const home = tempHome();
    saveHost(home, { icon: '🔥', wallpaper: '/tmp/a.jpg', layers: ['docker'] });
    const ask = prompter([]);
    await init(testContext(home, { prompter: ask }), {});
    expect(loadHost(home)).toEqual({
      icon: '🔥',
      wallpaper: '/tmp/a.jpg',
      layers: ['docker'],
    });
    expect(ask.asked).toEqual([]);
  });

  it('lets a flag replace a value already in host.toml', async () => {
    const home = tempHome();
    saveHost(home, { icon: '🔥', layers: ['docker'] });
    await init(testContext(home), { icon: '🏭', layers: '' });
    expect(loadHost(home)).toEqual({ icon: '🏭', layers: [] });
  });

  it('does not ask about docker, or detect nvidia, on a Mac, and refuses a layer it cannot take', async () => {
    const home = tempHome();
    const ask = prompter(['', '']);
    const mac = platformAt(home, { os: 'macos', arch: 'arm64' });
    await init(
      testContext(home, {
        platform: mac,
        prompter: ask,
        detectNvidia: () => true,
      }),
      {},
    );
    expect(ask.asked).toHaveLength(2);
    expect(loadHost(home)).toEqual({ layers: [] });
    await expect(
      init(testContext(home, { platform: mac }), { layers: 'docker' }),
    ).rejects.toThrow(/docker/);
  });

  it('writes nothing when a flag does not validate', async () => {
    const home = tempHome();
    await expect(init(testContext(home), { icon: 'abc' })).rejects.toThrow(
      /icon/,
    );
    expect(loadHost(home)).toEqual({});
  });
});
