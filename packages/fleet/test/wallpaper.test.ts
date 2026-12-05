import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { applyWallpaper, resolveWallpaper } from '../src/wallpaper';
import { platformAt, tempHome, testContext } from './helpers';

function picture(home: string): string {
  const path = join(home, 'Pictures', 'a.jpg');
  mkdirSync(join(home, 'Pictures'), { recursive: true });
  writeFileSync(path, 'jpeg');
  return path;
}

describe('the wallpaper', () => {
  it('sets both GNOME background keys to the file', async () => {
    const home = tempHome();
    const path = picture(home);
    const ctx = testContext(home, {
      env: { XDG_CURRENT_DESKTOP: 'ubuntu:GNOME' },
    });
    expect(await applyWallpaper(ctx, path)).toBe('applied');
    const sets = ctx.calls.filter((call) => call.args[0] === 'set');
    expect(sets.map((call) => call.args.slice(1))).toEqual([
      ['org.gnome.desktop.background', 'picture-uri', `file://${path}`],
      ['org.gnome.desktop.background', 'picture-uri-dark', `file://${path}`],
    ]);
  });

  it('changes nothing GNOME already shows', async () => {
    const home = tempHome();
    const path = picture(home);
    const ctx = testContext(home, {
      env: { XDG_CURRENT_DESKTOP: 'GNOME' },
      answer: (call) =>
        call.args[0] === 'get' ? { stdout: `'file://${path}'\n` } : {},
    });
    expect(await applyWallpaper(ctx, path)).toBe('unchanged');
    expect(ctx.calls.every((call) => call.args[0] === 'get')).toBe(true);
  });

  it('sets the picture of every desktop on macOS', async () => {
    const home = tempHome();
    const path = picture(home);
    const ctx = testContext(home, {
      platform: platformAt(home, { os: 'macos', arch: 'arm64' }),
    });
    expect(await applyWallpaper(ctx, path)).toBe('applied');
    const script = ctx.calls.at(-1)?.args.join(' ') ?? '';
    expect(ctx.calls.at(-1)?.command).toBe('osascript');
    expect(script).toContain(
      `every desktop to set picture to POSIX file "${path}"`,
    );
  });

  it('changes nothing macOS already shows', async () => {
    const home = tempHome();
    const path = picture(home);
    const ctx = testContext(home, {
      platform: platformAt(home, { os: 'macos', arch: 'arm64' }),
      answer: () => ({ stdout: `${path}\n` }),
    });
    expect(await applyWallpaper(ctx, path)).toBe('unchanged');
    expect(ctx.calls).toHaveLength(1);
  });

  it('skips a Linux desktop that is not GNOME, and says so', async () => {
    const home = tempHome();
    const ctx = testContext(home, { env: { XDG_CURRENT_DESKTOP: 'KDE' } });
    expect(await applyWallpaper(ctx, '/nonexistent.jpg')).toBe('skipped');
    expect(ctx.calls).toEqual([]);
    expect(ctx.logs.join()).toMatch(/no GNOME/);
  });

  it('expands ~/ and refuses a file that is not there', async () => {
    const home = tempHome();
    const path = picture(home);
    const ctx = testContext(home);
    expect(await resolveWallpaper(ctx, '~/Pictures/a.jpg')).toBe(path);
    await expect(
      resolveWallpaper(ctx, '~/Pictures/missing.jpg'),
    ).rejects.toThrow(/does not exist/);
  });

  it('downloads a URL once into the account data directory', async () => {
    const home = tempHome();
    let fetched = 0;
    const ctx = testContext(home, {
      fetch: async () => {
        fetched += 1;
        return new Response('image bytes');
      },
    });
    const path = await resolveWallpaper(ctx, 'https://example.com/pics/a.jpg');
    expect(
      path.startsWith(join(home, '.local', 'share', 'fleet', 'wallpaper')),
    ).toBe(true);
    expect(path.endsWith('.jpg')).toBe(true);
    expect(readFileSync(path, 'utf8')).toBe('image bytes');
    expect(await resolveWallpaper(ctx, 'https://example.com/pics/a.jpg')).toBe(
      path,
    );
    expect(fetched).toBe(1);
  });

  it('refuses a URL that does not answer', async () => {
    const home = tempHome();
    const ctx = testContext(home, {
      fetch: async () => new Response('', { status: 404 }),
    });
    await expect(
      resolveWallpaper(ctx, 'https://example.com/a.jpg'),
    ).rejects.toThrow(/HTTP 404/);
    expect(existsSync(join(home, '.local'))).toBe(false);
  });
});
