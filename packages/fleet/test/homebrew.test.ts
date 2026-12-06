import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { dependencies, HOMEBREW_PREFIX, packageDir } from '../src/homebrew';

let prefix: string;

beforeEach(() => {
  prefix = mkdtempSync(join(tmpdir(), 'fleet-homebrew-'));
});

afterEach(() => {
  rmSync(prefix, { recursive: true, force: true });
});

/** A package under the prefix whose receipt holds `receipt` verbatim. */
function install(name: string, receipt: string): void {
  const dir = packageDir(prefix, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'INSTALL_RECEIPT.json'), receipt);
}

/** A package whose receipt lists each of `deps` as a runtime dependency. */
function installWith(name: string, ...deps: (string | null)[]): void {
  install(
    name,
    JSON.stringify({
      homebrew_version: '5.1.15 (mise)',
      runtime_dependencies: deps.map((full_name) => ({
        full_name,
        version: '1.0',
        declared_directly: true,
      })),
    }),
  );
}

describe('packageDir', () => {
  it('is <prefix>/opt/<name>', () => {
    expect(packageDir('/opt/homebrew', 'python@3.15')).toBe(
      '/opt/homebrew/opt/python@3.15',
    );
  });

  it('defaults to the Apple silicon prefix', () => {
    expect(HOMEBREW_PREFIX).toBe('/opt/homebrew');
  });
});

describe('dependencies', () => {
  it('reads the direct dependencies from the receipt', () => {
    installWith('podman-compose', 'libyaml', 'podman', 'python@3.15');
    expect(dependencies(prefix, ['podman-compose'])).toEqual(
      new Set(['libyaml', 'podman', 'python@3.15']),
    );
  });

  it('follows the receipts of dependencies until no new package appears', () => {
    installWith('podman-compose', 'python@3.15');
    installWith('python@3.15', 'openssl@4', 'sqlite');
    installWith('openssl@4', 'ca-certificates');
    expect(dependencies(prefix, ['podman-compose'])).toEqual(
      new Set(['python@3.15', 'openssl@4', 'sqlite', 'ca-certificates']),
    );
  });

  it("names a tap's formula by the last segment of its full_name", () => {
    installWith('krunkit', 'slp/krun/libkrun-efi');
    expect(dependencies(prefix, ['krunkit'])).toEqual(new Set(['libkrun-efi']));
  });

  it("finds a tap-qualified given package's receipt by its formula name", () => {
    installWith('podman-compose', 'python@3.15');
    installWith('python@3.15', 'openssl@4');
    expect(dependencies(prefix, ['homebrew/core/podman-compose'])).toEqual(
      new Set(['python@3.15', 'openssl@4']),
    );
  });

  it('stops at a cycle', () => {
    installWith('a', 'b');
    installWith('b', 'a');
    expect(dependencies(prefix, ['a'])).toEqual(new Set(['a', 'b']));
  });

  it('leaves out a given package no other one depends on', () => {
    installWith('a', 'c');
    installWith('b');
    expect(dependencies(prefix, ['a', 'b'])).toEqual(new Set(['c']));
  });

  it('takes a package with no receipt as having no dependencies', () => {
    mkdirSync(packageDir(prefix, 'bare'), { recursive: true });
    installWith('a', 'gone');
    expect(dependencies(prefix, ['bare', 'missing', 'a'])).toEqual(
      new Set(['gone']),
    );
  });

  it('takes a malformed receipt as listing no dependencies', () => {
    install('broken', '{ not json');
    install('wrong', JSON.stringify({ runtime_dependencies: 'python' }));
    installWith('a', 'broken', 'wrong');
    expect(dependencies(prefix, ['a'])).toEqual(new Set(['broken', 'wrong']));
  });

  it('skips an entry whose full_name is null or absent', () => {
    install(
      'a',
      JSON.stringify({
        runtime_dependencies: [{ full_name: null }, {}, { full_name: 'b' }],
      }),
    );
    expect(dependencies(prefix, ['a'])).toEqual(new Set(['b']));
  });

  it('takes a receipt without runtime_dependencies as listing none', () => {
    install('a', JSON.stringify({ homebrew_version: '5.1.15 (mise)' }));
    expect(dependencies(prefix, ['a'])).toEqual(new Set());
  });
});
