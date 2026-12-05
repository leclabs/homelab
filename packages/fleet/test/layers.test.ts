import { describe, expect, it } from 'vitest';
import { FleetError } from '../src/exec';
import { selectLayers } from '../src/layers';

const linux = { os: 'linux', arch: 'x64' } as const;
const mac = { os: 'macos', arch: 'arm64' } as const;
const intelMac = { os: 'macos', arch: 'x64' } as const;

describe('layer selection', () => {
  it('gives every host base and its OS layer', () => {
    expect(selectLayers(linux, {})).toEqual(['base', 'linux']);
    expect(selectLayers(mac, {})).toEqual(['base', 'macos']);
  });

  it('adds the Intel layer on an Intel Mac alone', () => {
    expect(selectLayers(intelMac, {})).toEqual(['base', 'macos', 'macos-x64']);
    expect(selectLayers({ os: 'linux', arch: 'x64' }, {})).not.toContain(
      'macos-x64',
    );
    expect(selectLayers({ os: 'macos', arch: 'arm64' }, {})).not.toContain(
      'macos-x64',
    );
  });

  it('adds an opt-in layer only when host.toml lists it', () => {
    expect(selectLayers(linux, { layers: ['docker'] })).toEqual([
      'base',
      'linux',
      'docker',
    ]);
    expect(selectLayers(linux, { layers: ['nvidia'] })).toEqual([
      'base',
      'linux',
      'nvidia',
    ]);
    expect(selectLayers(linux, { layers: [] })).toEqual(['base', 'linux']);
  });

  it('keeps the opt-ins in one order whatever order host.toml lists them', () => {
    expect(selectLayers(linux, { layers: ['docker', 'nvidia'] })).toEqual([
      'base',
      'linux',
      'nvidia',
      'docker',
    ]);
  });

  it('does not repeat a layer listed twice', () => {
    expect(selectLayers(linux, { layers: ['docker', 'docker'] })).toEqual([
      'base',
      'linux',
      'docker',
    ]);
  });

  it('refuses docker and nvidia on macOS', () => {
    expect(() => selectLayers(mac, { layers: ['docker'] })).toThrow(FleetError);
    expect(() => selectLayers(mac, { layers: ['nvidia'] })).toThrow(
      /linux x64/,
    );
  });

  it('refuses nvidia on arm64 Linux, which its apt source does not serve', () => {
    expect(() =>
      selectLayers({ os: 'linux', arch: 'arm64' }, { layers: ['nvidia'] }),
    ).toThrow(/x64/);
    expect(
      selectLayers({ os: 'linux', arch: 'arm64' }, { layers: ['docker'] }),
    ).toContain('docker');
  });
});
