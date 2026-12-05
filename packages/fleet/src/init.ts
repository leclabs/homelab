import type { Context } from './context';
import {
  type Host,
  type OptInLayer,
  loadHost,
  saveHost,
  validateHost,
  writeKey,
} from './host';
import { selectLayers } from './layers';

export interface InitOptions {
  icon?: string;
  wallpaper?: string;
  /** Opt-in layers, comma-separated; replaces whatever host.toml holds. */
  layers?: string;
}

/** Asks until the answer passes `accept`; an empty answer means "leave it". */
async function askValid(
  ctx: Context,
  question: string,
  accept: (answer: string) => void,
): Promise<string | undefined> {
  for (;;) {
    const answer = await ctx.prompter?.ask(question);
    if (!answer) return undefined;
    try {
      accept(answer);
      return answer;
    } catch (error) {
      ctx.warn(error instanceof Error ? error.message : String(error));
    }
  }
}

/**
 * Creates host.toml, or completes the one there. A value comes from its flag,
 * else from what is already in the file, else from detection (an NVIDIA GPU),
 * else from a question when someone can answer; otherwise it stays unset.
 */
export async function init(ctx: Context, options: InitOptions): Promise<Host> {
  const { home } = ctx.platform.account;
  let host = loadHost(home);

  if (options.icon !== undefined) {
    host = writeKey(host, 'icon', options.icon);
  } else if (host.icon === undefined) {
    const answer = await askValid(
      ctx,
      'Prompt emoji for this host (Enter for the default 💻): ',
      (value) => writeKey(host, 'icon', value),
    );
    if (answer) host = writeKey(host, 'icon', answer);
  }

  if (options.wallpaper !== undefined) {
    host = writeKey(host, 'wallpaper', options.wallpaper);
  } else if (host.wallpaper === undefined) {
    const answer = await askValid(
      ctx,
      'Wallpaper, a path or URL (Enter to skip): ',
      (value) => writeKey(host, 'wallpaper', value),
    );
    if (answer) host = writeKey(host, 'wallpaper', answer);
  }

  if (options.layers !== undefined) {
    host = writeKey(host, 'layers', options.layers);
  } else if (host.layers === undefined) {
    const { os, arch } = ctx.platform;
    const layers: OptInLayer[] = [];
    const available = (name: OptInLayer) => {
      try {
        selectLayers({ os, arch }, { layers: [name] });
        return true;
      } catch {
        return false;
      }
    };
    if (available('nvidia') && ctx.detectNvidia()) layers.push('nvidia');
    if (available('docker')) {
      const answer = await ctx.prompter?.ask(
        'Install Docker Engine on this host? [y/N] ',
      );
      if (answer && /^y(es)?$/i.test(answer)) layers.push('docker');
    }
    host = writeKey(host, 'layers', layers.join(','));
  }

  const checked = validateHost(host);
  selectLayers(ctx.platform, checked);
  const path = saveHost(home, checked);
  ctx.log(`wrote ${path}`);
  return checked;
}
