import {
  cpSync,
  lstatSync,
  mkdirSync,
  readlinkSync,
  symlinkSync,
} from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { parse } from 'smol-toml';
import { buildFragments, FRAGMENT_PREFIX, miseConfigDir } from './baseline';
import type { Host } from './host';
import type { Platform } from './platform';

/** A path the baseline links, and the fleet file the link points at. */
export interface Owned {
  target: string;
  source: string;
}

export interface Saved {
  target: string;
  backup: string;
}

type Entry = Record<string, unknown>;

/**
 * A whole-file entry fleet owns: a link to its source (`mode = "symlink"`, the
 * one whole-file kind the baseline uses). A copy is a file mise rewrites on
 * every apply, and one that fleet saved each run would grow the backups daily,
 * so any other mode owns nothing.
 */
function isOwnedLink(entry: unknown): entry is Entry & { source: string } {
  if (typeof entry !== 'object' || entry === null) return false;
  const e = entry as Entry;
  return typeof e.source === 'string' && e.mode === 'symlink';
}

/**
 * The paths the host's layers link or copy into place, with the fleet file each
 * comes from: the paths fleet owns. Block, line and merge entries edit a file
 * the user may also write, and other modes are not links, so they own nothing.
 */
export function ownedPaths(
  platform: Platform,
  host: Host,
  assetsDir?: string,
): Owned[] {
  const { home } = platform.account;
  const confD = join(miseConfigDir(home), 'conf.d');
  const owned: Owned[] = [];
  for (const [name, files] of buildFragments(platform, host, assetsDir)) {
    if (!name.startsWith(FRAGMENT_PREFIX)) continue;
    const config = files.get('mise.toml');
    if (config === undefined) continue;
    const dotfiles = parse(config.toString()).dotfiles;
    if (typeof dotfiles !== 'object' || dotfiles === null) continue;
    for (const [key, entry] of Object.entries(dotfiles)) {
      if (!key.startsWith('~/') || !isOwnedLink(entry)) continue;
      owned.push({
        target: join(home, key.slice(2)),
        source: join(confD, name, entry.source),
      });
    }
  }
  return owned;
}

function exists(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

/** Whether the target already is the link the baseline would make. */
function isOurLink(owned: Owned): boolean {
  try {
    if (!lstatSync(owned.target).isSymbolicLink()) return false;
    const link = readlinkSync(owned.target);
    return resolve(dirname(owned.target), link) === owned.source;
  } catch {
    return false;
  }
}

/**
 * The files the user holds where the baseline links its own, which `fleet
 * apply` replaces. Each is copied, as it is, under
 * `~/.local/share/fleet/backups/<stamp>/` at its path relative to the home (a
 * link as a link, even one whose target is gone), so restoring one is a copy
 * back. Nothing is copied when `dryRun` is set.
 */
export function saveReplaced(
  platform: Platform,
  owned: Owned[],
  options: { dryRun?: boolean; now?: Date } = {},
): Saved[] {
  const { home } = platform.account;
  const stamp = (options.now ?? new Date())
    .toISOString()
    .replace(/\.\d+Z$/, 'Z')
    .replaceAll(':', '-');
  const saved: Saved[] = [];
  for (const entry of owned) {
    if (!exists(entry.target) || isOurLink(entry)) continue;
    const backup = join(
      home,
      '.local',
      'share',
      'fleet',
      'backups',
      stamp,
      relative(home, entry.target),
    );
    if (!options.dryRun) {
      mkdirSync(dirname(backup), { recursive: true });
      if (lstatSync(entry.target).isSymbolicLink()) {
        // A link is saved as a link, its target string as it is: one whose
        // target is gone cannot be copied.
        symlinkSync(readlinkSync(entry.target), backup);
      } else {
        cpSync(entry.target, backup, {
          recursive: true,
          verbatimSymlinks: true,
          errorOnExist: true,
          force: false,
        });
      }
    }
    saved.push({ target: entry.target, backup });
  }
  return saved;
}
