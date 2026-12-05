import { describe, expect, it } from 'vitest';
import { configGet, configSet } from '../src/config';
import { loadHost, saveHost } from '../src/host';
import { tempHome, testContext } from './helpers';

describe('fleet config', () => {
  it('prints a key it holds', () => {
    const home = tempHome();
    saveHost(home, { icon: '🔥', layers: ['nvidia', 'docker'] });
    const ctx = testContext(home);
    expect(configGet(ctx, 'icon')).toBe(true);
    expect(configGet(ctx, 'layers')).toBe(true);
    expect(ctx.logs).toEqual(['🔥', 'nvidia,docker']);
  });

  it('reports a key that is not set, and prints an unset list as empty', () => {
    const home = tempHome();
    const ctx = testContext(home);
    expect(configGet(ctx, 'wallpaper')).toBe(false);
    expect(configGet(ctx, 'layers')).toBe(true);
    expect(ctx.logs).toEqual(['']);
  });

  it('sets a key in a new host.toml, and a list from comma-separated text', () => {
    const home = tempHome();
    const ctx = testContext(home);
    configSet(ctx, 'icon', '🔥');
    configSet(ctx, 'layers', 'docker,nvidia');
    expect(loadHost(home)).toEqual({
      icon: '🔥',
      layers: ['docker', 'nvidia'],
    });
  });

  it('removes a key given no value', () => {
    const home = tempHome();
    saveHost(home, { icon: '🔥', wallpaper: '/tmp/a.jpg' });
    configSet(testContext(home), 'wallpaper', undefined);
    expect(loadHost(home)).toEqual({ icon: '🔥' });
  });

  it('refuses an unknown key, naming the keys there are', () => {
    const ctx = testContext(tempHome());
    expect(() => configGet(ctx, 'colour')).toThrow(/icon, wallpaper, layers/);
    expect(() => configSet(ctx, 'colour', 'red')).toThrow(/unknown key/);
  });

  it('refuses a value that does not validate and keeps the file as it was', () => {
    const home = tempHome();
    saveHost(home, { icon: '🔥' });
    expect(() => configSet(testContext(home), 'icon', 'abc')).toThrow(/icon/);
    expect(() => configSet(testContext(home), 'layers', 'linux')).toThrow();
    expect(loadHost(home)).toEqual({ icon: '🔥' });
  });
});
