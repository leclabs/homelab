import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FleetError } from '../src/exec';
import {
  hostPath,
  isPromptEmoji,
  isWallpaper,
  loadHost,
  parseHost,
  readKey,
  saveHost,
  stringifyHost,
  writeKey,
} from '../src/host';
import { tempHome } from './helpers';

describe('host.toml validation', () => {
  it('accepts the empty file', () => {
    expect(parseHost('')).toEqual({});
  });

  it('accepts every key', () => {
    const host = parseHost(
      'icon = "🔥"\nwallpaper = "https://example.com/a.jpg"\nlayers = ["nvidia", "docker"]\n',
    );
    expect(host).toEqual({
      icon: '🔥',
      wallpaper: 'https://example.com/a.jpg',
      layers: ['nvidia', 'docker'],
    });
  });

  it('rejects a key it does not know, naming the file', () => {
    expect(() => parseHost('colour = "red"', 'host.toml')).toThrow(
      /host\.toml.*colour|Unrecognized/s,
    );
  });

  it('rejects a layer that is not opt-in', () => {
    expect(() => parseHost('layers = ["linux"]')).toThrow(FleetError);
    expect(() => parseHost('layers = ["macos"]')).toThrow(FleetError);
  });

  it('rejects text that is not TOML', () => {
    expect(() => parseHost('icon = ')).toThrow(FleetError);
  });

  it('names the key whose value is wrong', () => {
    expect(() => parseHost('icon = "abc"')).toThrow(/icon/);
    expect(() => parseHost('wallpaper = "relative/path.jpg"')).toThrow(
      /wallpaper/,
    );
  });
});

describe('the prompt icon', () => {
  it.each(['🔥', '🏭', '⚡', '🟠', '🪨', '💻'])(
    'accepts %s, one wide emoji',
    (icon) => {
      expect(isPromptEmoji(icon)).toBe(true);
    },
  );

  it.each([
    ['', 'nothing'],
    ['ab', 'text'],
    ['🔥🔥', 'two emoji'],
    ['\u2764\uFE0F', 'an emoji that needs the variation selector'],
    ['\u{1F5A5}\uFE0F', 'the desktop computer, which needs VS16'],
    ['\u{1F44D}\u{1F3FD}', 'an emoji with a skin tone'],
    ['5', 'a digit'],
  ])('rejects %j, %s', (icon) => {
    expect(isPromptEmoji(icon)).toBe(false);
  });
});

describe('the wallpaper', () => {
  it.each([
    '/usr/share/backgrounds/a.jpg',
    '~/Pictures/a.png',
    'https://example.com/a.jpg',
    'http://x.test/b',
  ])('accepts %s', (value) => expect(isWallpaper(value)).toBe(true));

  it.each([
    'a.jpg',
    'Pictures/a.jpg',
    'ftp://example.com/a.jpg',
    'file:///a.jpg',
    'https://',
    '',
  ])('rejects %j', (value) => expect(isWallpaper(value)).toBe(false));
});

describe('host.toml on disk', () => {
  it('loads as the empty host where the file is absent', () => {
    expect(loadHost(tempHome())).toEqual({});
  });

  it('round-trips through save and load', () => {
    const home = tempHome();
    const path = saveHost(home, { icon: '🔥', layers: ['docker'] });
    expect(path).toBe(hostPath(home));
    expect(loadHost(home)).toEqual({ icon: '🔥', layers: ['docker'] });
  });

  it('refuses to load a file that does not validate', () => {
    const home = tempHome();
    mkdirSync(dirname(hostPath(home)), { recursive: true });
    writeFileSync(hostPath(home), 'icon = "abc"\n');
    expect(() => loadHost(home)).toThrow(/icon/);
  });

  it('refuses to save an invalid host', () => {
    expect(() => saveHost(tempHome(), { icon: 'abc' })).toThrow(FleetError);
  });

  it('writes the keys in a fixed order', () => {
    expect(stringifyHost({ layers: ['nvidia'], icon: '🔥' })).toBe(
      'icon = "🔥"\nlayers = [ "nvidia" ]\n',
    );
  });
});

describe('reading and writing a key from text', () => {
  it('reads a list as comma-separated items', () => {
    expect(readKey({ layers: ['nvidia', 'docker'] }, 'layers')).toBe(
      'nvidia,docker',
    );
    expect(readKey({}, 'icon')).toBeUndefined();
  });

  it('writes a list from comma-separated text, trimmed', () => {
    expect(writeKey({}, 'layers', 'nvidia, docker')).toEqual({
      layers: ['nvidia', 'docker'],
    });
    expect(writeKey({ layers: ['docker'] }, 'layers', '')).toEqual({
      layers: [],
    });
  });

  it('removes a key given no text', () => {
    expect(writeKey({ icon: '🔥', layers: [] }, 'icon', undefined)).toEqual({
      layers: [],
    });
  });

  it('refuses a value that does not validate, leaving the host as it was', () => {
    const host = { icon: '🔥' };
    expect(() => writeKey(host, 'icon', 'abc')).toThrow(FleetError);
    expect(host).toEqual({ icon: '🔥' });
  });
});
