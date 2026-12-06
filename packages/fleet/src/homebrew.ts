import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

/**
 * Homebrew's layout and install receipt, as mise's brew manager writes them:
 * each package lives in `<prefix>/opt/<name>`, a link to its keg, which holds
 * `INSTALL_RECEIPT.json`. mise installs formulae itself, with no `brew` command
 * on the host, so the receipt is the only record of a package's dependencies
 * (decision 0013).
 */

/** Where mise's brew manager installs on Apple silicon. */
export const HOMEBREW_PREFIX = '/opt/homebrew';

/** A package's own directory under a prefix. */
export function packageDir(prefix: string, name: string): string {
  return join(prefix, 'opt', name);
}

/** What verify reads of `INSTALL_RECEIPT.json`; Homebrew's `Tab` writes it. */
const Receipt = z.object({
  runtime_dependencies: z
    .array(z.object({ full_name: z.string().nullish() }))
    .nullish(),
});

/**
 * The name of a formula's directory under `<prefix>/opt`: the last path segment
 * of its name as requested or recorded (a tap's formula is `<user>/<tap>/<name>`,
 * as in `homebrew/core/podman-compose`); undefined where none is left.
 */
function formulaName(name: string | null | undefined): string | undefined {
  const last = name?.slice(name.lastIndexOf('/') + 1);
  return last && last !== '.' && last !== '..' ? last : undefined;
}

/**
 * The packages a package's receipt lists in `runtime_dependencies`, each by its
 * formula name. A package with no readable or well-formed receipt lists none.
 */
function receiptDependencies(prefix: string, name: string): string[] {
  let raw: unknown;
  try {
    const path = join(packageDir(prefix, name), 'INSTALL_RECEIPT.json');
    raw = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return [];
  }
  const receipt = Receipt.safeParse(raw);
  if (!receipt.success) return [];
  return (receipt.data.runtime_dependencies ?? [])
    .map(({ full_name }) => formulaName(full_name))
    .filter((dependency): dependency is string => dependency !== undefined);
}

/**
 * Every package the given packages depend on, directly or through other
 * packages: the receipts are followed until no new package appears. A given
 * package, tap-qualified or not, is found by its formula name, and is in the
 * result only where another one depends on it.
 */
export function dependencies(
  prefix: string,
  packages: Iterable<string>,
): Set<string> {
  const found = new Set<string>();
  const read = new Set<string>();
  const pending = [...packages]
    .map(formulaName)
    .filter((name): name is string => name !== undefined);
  for (let name = pending.pop(); name !== undefined; name = pending.pop()) {
    if (read.has(name)) continue;
    read.add(name);
    for (const dependency of receiptDependencies(prefix, name)) {
      found.add(dependency);
      if (!read.has(dependency)) pending.push(dependency);
    }
  }
  return found;
}
