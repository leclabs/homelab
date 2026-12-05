import type { Context } from './context';
import { assertKey, loadHost, readKey, saveHost, writeKey } from './host';

/** Prints a key's value; false when the key has none. A list prints as comma-separated items. */
export function configGet(ctx: Context, key: string): boolean {
  const name = assertKey(key);
  const host = loadHost(ctx.platform.account.home);
  const value = readKey(host, name) ?? (name === 'layers' ? '' : undefined);
  if (value === undefined) return false;
  ctx.log(value);
  return true;
}

/** Sets a key, or removes it when no value is given; the file is written only when the result is valid. */
export function configSet(
  ctx: Context,
  key: string,
  value: string | undefined,
): void {
  const name = assertKey(key);
  const home = ctx.platform.account.home;
  saveHost(home, writeKey(loadHost(home), name, value));
}
