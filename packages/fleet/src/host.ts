import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parse, stringify } from 'smol-toml';
import { z } from 'zod';
import { FleetError } from './exec';

/** The layers a host opts into; the OS layers are chosen automatically. */
export const OPT_IN_LAYERS = ['nvidia', 'docker'] as const;
export type OptInLayer = (typeof OPT_IN_LAYERS)[number];

/**
 * A prompt emoji draws two cells wide in the terminal and in starship's width
 * table alike only when it is one code point with emoji presentation: an emoji
 * that needs the variation selector U+FE0F is one cell by the table and two as
 * drawn, so the prompt's rule overruns.
 */
export function isPromptEmoji(value: string): boolean {
  return [...value].length === 1 && /^\p{Emoji_Presentation}$/u.test(value);
}

/** A wallpaper is an http(s) URL or a path: absolute, or under `~/`. */
export function isWallpaper(value: string): boolean {
  if (/^https?:\/\//i.test(value)) return URL.canParse(value);
  return value.startsWith('/') || value.startsWith('~/');
}

export const HostSchema = z
  .object({
    icon: z
      .string()
      .refine(isPromptEmoji, {
        message:
          'must be one emoji that needs no variation selector (U+FE0F), such as 🔥',
      })
      .optional(),
    wallpaper: z
      .string()
      .refine(isWallpaper, {
        message: 'must be an http(s) URL or a path, absolute or under ~/',
      })
      .optional(),
    layers: z.array(z.enum(OPT_IN_LAYERS)).optional(),
  })
  .strict();

export type Host = z.infer<typeof HostSchema>;

export const HOST_KEYS = ['icon', 'wallpaper', 'layers'] as const;
export type HostKey = (typeof HOST_KEYS)[number];

export function hostPath(home: string): string {
  return join(home, '.config', 'fleet', 'host.toml');
}

export function validateHost(value: unknown, source = 'host.toml'): Host {
  const result = HostSchema.safeParse(value);
  if (result.success) return result.data;
  const lines = result.error.issues.map((issue) => {
    const key = issue.path.join('.');
    return `${source}${key ? `: ${key}` : ''}: ${issue.message}`;
  });
  throw new FleetError(lines.join('\n'));
}

export function parseHost(text: string, source = 'host.toml'): Host {
  let data: unknown;
  try {
    data = parse(text);
  } catch (error) {
    throw new FleetError(
      `${source}: ${error instanceof Error ? error.message : error}`,
    );
  }
  return validateHost(data, source);
}

export function stringifyHost(host: Host): string {
  const ordered: Record<string, unknown> = {};
  for (const key of HOST_KEYS) {
    if (host[key] !== undefined) ordered[key] = host[key];
  }
  return stringify(ordered);
}

/** The host's configuration; the empty configuration where host.toml is absent. */
export function loadHost(home: string): Host {
  const path = hostPath(home);
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw error;
  }
  return parseHost(text, path);
}

export function saveHost(home: string, host: Host): string {
  const path = hostPath(home);
  const valid = validateHost(host);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, stringifyHost(valid));
  return path;
}

export function assertKey(key: string): HostKey {
  if ((HOST_KEYS as readonly string[]).includes(key)) return key as HostKey;
  throw new FleetError(
    `unknown key "${key}"; the keys are ${HOST_KEYS.join(', ')}`,
  );
}

/** The value of a key as text; a list is its items joined by commas. */
export function readKey(host: Host, key: HostKey): string | undefined {
  const value = host[key];
  return Array.isArray(value) ? value.join(',') : value;
}

/** The host with a key set from text, or removed when no text is given. */
export function writeKey(
  host: Host,
  key: HostKey,
  text: string | undefined,
): Host {
  const next: Record<string, unknown> = { ...host };
  if (text === undefined) {
    delete next[key];
  } else if (key === 'layers') {
    next.layers = text
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
  } else {
    next[key] = text;
  }
  return validateHost(next);
}
