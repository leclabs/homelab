import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import type { Context } from './context';
import { FleetError } from './exec';

export type WallpaperResult = 'applied' | 'unchanged' | 'skipped';

/** The wallpaper as a file: a path as given, a URL downloaded once into the account's data directory. */
export async function resolveWallpaper(
  ctx: Context,
  wallpaper: string,
): Promise<string> {
  const { home } = ctx.platform.account;
  if (!/^https?:\/\//i.test(wallpaper)) {
    const path = wallpaper.startsWith('~/')
      ? join(home, wallpaper.slice(2))
      : wallpaper;
    if (!existsSync(path))
      throw new FleetError(`wallpaper ${path} does not exist`);
    return path;
  }
  const url = new URL(wallpaper);
  const extension = extname(url.pathname) || '.img';
  const hash = createHash('sha256')
    .update(wallpaper)
    .digest('hex')
    .slice(0, 16);
  const path = join(
    home,
    '.local',
    'share',
    'fleet',
    'wallpaper',
    `${hash}${extension}`,
  );
  if (existsSync(path)) return path;
  const response = await ctx.fetch(wallpaper);
  if (!response.ok)
    throw new FleetError(`wallpaper ${wallpaper}: HTTP ${response.status}`);
  mkdirSync(join(home, '.local', 'share', 'fleet', 'wallpaper'), {
    recursive: true,
  });
  writeFileSync(path, Buffer.from(await response.arrayBuffer()));
  return path;
}

async function applyGnome(
  ctx: Context,
  path: string,
): Promise<WallpaperResult> {
  const uri = `file://${encodeURI(path)}`;
  let changed = false;
  for (const key of ['picture-uri', 'picture-uri-dark']) {
    const current = await ctx.exec('gsettings', [
      'get',
      'org.gnome.desktop.background',
      key,
    ]);
    if (current.code === 0 && current.stdout.trim() === `'${uri}'`) continue;
    const set = await ctx.exec('gsettings', [
      'set',
      'org.gnome.desktop.background',
      key,
      uri,
    ]);
    if (set.code !== 0)
      throw new FleetError(`gsettings set ${key}: ${set.stderr.trim()}`);
    changed = true;
  }
  return changed ? 'applied' : 'unchanged';
}

async function applyMacos(
  ctx: Context,
  path: string,
): Promise<WallpaperResult> {
  if (/["\\]/.test(path))
    throw new FleetError(`wallpaper path ${path} has a quote or backslash`);
  const current = await ctx.exec('osascript', [
    '-e',
    'tell application "System Events" to get picture of current desktop',
  ]);
  if (current.code === 0 && current.stdout.trim() === path) return 'unchanged';
  const set = await ctx.exec('osascript', [
    '-e',
    `tell application "System Events" to tell every desktop to set picture to POSIX file "${path}"`,
  ]);
  if (set.code !== 0) throw new FleetError(`osascript: ${set.stderr.trim()}`);
  return 'applied';
}

/** Applies the wallpaper where the desktop is GNOME or macOS; any other desktop is skipped, said so. */
export async function applyWallpaper(
  ctx: Context,
  wallpaper: string,
): Promise<WallpaperResult> {
  const { os } = ctx.platform;
  const gnome =
    os === 'linux' && /gnome/i.test(ctx.env.XDG_CURRENT_DESKTOP ?? '');
  if (os === 'linux' && !gnome) {
    ctx.log('wallpaper: skipped, no GNOME session here');
    return 'skipped';
  }
  const path = await resolveWallpaper(ctx, wallpaper);
  const result = await (gnome ? applyGnome(ctx, path) : applyMacos(ctx, path));
  ctx.log(`wallpaper: ${result}`);
  return result;
}
