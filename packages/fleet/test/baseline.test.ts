import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { parse } from 'smol-toml';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ICON,
  defaultAssetsDir,
  renderBaseline,
} from '../src/baseline';
import { type Doc, platformAt, tempHome } from './helpers';

const confD = (home: string) => join(home, '.config', 'mise', 'conf.d');
const read = (home: string, path: string) =>
  readFileSync(join(confD(home), path), 'utf8');
const fragments = (home: string) =>
  readdirSync(confD(home))
    .filter((name) => name.startsWith('fleet-'))
    .sort();

describe('rendering the baseline into a HOME', () => {
  it('writes one fragment per layer plus the host fragment', () => {
    const home = tempHome();
    const rendered = renderBaseline(platformAt(home), {});
    expect(rendered.layers).toEqual(['base', 'linux']);
    expect(fragments(home)).toEqual([
      'fleet-base',
      'fleet-host',
      'fleet-linux',
    ]);
    for (const name of fragments(home)) {
      expect(() => parse(read(home, `${name}/mise.toml`))).not.toThrow();
    }
  });

  it('carries the dotfiles beside the base layer, where its relative sources resolve', () => {
    const home = tempHome();
    renderBaseline(platformAt(home), {});
    const base = parse(read(home, 'fleet-base/mise.toml')) as {
      dotfiles: Record<string, { source?: string }>;
    };
    const sources = Object.values(base.dotfiles).flatMap((entry) =>
      entry.source ? [entry.source] : [],
    );
    expect(sources.length).toBeGreaterThan(5);
    for (const source of sources) {
      expect(existsSync(join(confD(home), 'fleet-base', source)), source).toBe(
        true,
      );
    }
  });

  it('exempts fleet, and only fleet, from the release-age hold on every host', () => {
    for (const os of ['linux', 'macos'] as const) {
      const home = tempHome();
      renderBaseline(platformAt(home, { os }), {});
      const base = parse(read(home, 'fleet-base/mise.toml')) as Doc;
      expect(base.settings.minimum_release_age_excludes).toEqual([
        'npm:@leclabs/fleet',
      ]);
    }
  });

  it('puts the host icon in the prompt config', () => {
    const home = tempHome();
    renderBaseline(platformAt(home), { icon: '🔥' });
    const starship = read(home, 'fleet-base/dotfiles/starship.toml');
    expect(starship).toContain('printf "%s %s" "🔥" "$HOST"');
    expect(starship).not.toContain('@ICON@');
    expect(() => parse(starship)).not.toThrow();
  });

  it('falls back to the default icon, and keeps the prompt glyphs byte for byte', () => {
    const home = tempHome();
    renderBaseline(platformAt(home), {});
    const rendered = read(home, 'fleet-base/dotfiles/starship.toml');
    expect(rendered).toContain(`"${DEFAULT_ICON}"`);
    const source = readFileSync(
      join(defaultAssetsDir(), 'dotfiles', 'starship.toml'),
      'utf8',
    );
    const glyphs = (text: string) =>
      [...text].filter((c) => c >= '\uE000' && c <= '\uF8FF').join('');
    expect(glyphs(rendered)).toBe(glyphs(source));
    expect(glyphs(source).length).toBeGreaterThan(0);
  });

  it('adds the OS layers of macOS, and the Intel layer on an Intel Mac', () => {
    const arm = tempHome();
    renderBaseline(platformAt(arm, { os: 'macos', arch: 'arm64' }), {});
    expect(fragments(arm)).toEqual(['fleet-base', 'fleet-host', 'fleet-macos']);
    const intel = tempHome();
    renderBaseline(platformAt(intel, { os: 'macos', arch: 'x64' }), {});
    expect(fragments(intel)).toEqual([
      'fleet-base',
      'fleet-host',
      'fleet-macos',
      'fleet-macos-x64',
    ]);
  });

  it('adds an opt-in layer and puts the account in the docker group through the host fragment', () => {
    const home = tempHome();
    renderBaseline(platformAt(home, { user: 'lex', group: 'lex' }), {
      layers: ['docker', 'nvidia'],
    });
    expect(fragments(home)).toEqual([
      'fleet-base',
      'fleet-docker',
      'fleet-host',
      'fleet-linux',
      'fleet-nvidia',
    ]);
    const docker = parse(read(home, 'fleet-docker/mise.toml')) as Doc;
    expect(Object.keys(docker.bootstrap.packages)).toEqual(
      expect.arrayContaining([
        'apt:docker-ce',
        'apt:docker-ce-cli',
        'apt:containerd.io',
        'apt:docker-buildx-plugin',
        'apt:docker-compose-plugin',
      ]),
    );
    expect(docker.bootstrap.files['/etc/docker/daemon.json'].content).toContain(
      '"log-driver": "local"',
    );
    const host = parse(read(home, 'fleet-host/mise.toml')) as Doc;
    expect(host.bootstrap.users.lex).toEqual({
      group: 'lex',
      groups: ['docker'],
    });
  });

  it('declares no account without the docker layer', () => {
    const home = tempHome();
    renderBaseline(platformAt(home), { layers: ['nvidia'] });
    expect(parse(read(home, 'fleet-host/mise.toml'))).toEqual({});
  });

  it('refuses an account name it cannot declare safely', () => {
    expect(() =>
      renderBaseline(platformAt(tempHome(), { user: 'bad name' }), {
        layers: ['docker'],
      }),
    ).toThrow(/cannot declare account/);
  });

  it('rewrites nothing the second time', () => {
    const home = tempHome();
    const host = { icon: '🔥' as const, layers: ['docker' as const] };
    expect(
      renderBaseline(platformAt(home), host).written.length,
    ).toBeGreaterThan(10);
    expect(renderBaseline(platformAt(home), host)).toMatchObject({
      written: [],
      removed: [],
    });
  });

  it('removes the fragment of a layer the host dropped, and files the assets no longer hold', () => {
    const home = tempHome();
    renderBaseline(platformAt(home), { layers: ['docker'] });
    writeFileSync(
      join(confD(home), 'fleet-base', 'dotfiles', 'retired'),
      'old',
    );
    const rendered = renderBaseline(platformAt(home), {});
    expect(fragments(home)).toEqual([
      'fleet-base',
      'fleet-host',
      'fleet-linux',
    ]);
    expect(rendered.removed).toEqual(
      expect.arrayContaining([
        'fleet-docker',
        join('fleet-base', 'dotfiles', 'retired'),
      ]),
    );
  });

  it('leaves the files that are not its own alone', () => {
    const home = tempHome();
    mkdirSync(confD(home), { recursive: true });
    writeFileSync(join(confD(home), 'mine.toml'), '[tools]\nnode = "22"\n');
    writeFileSync(
      join(home, '.config', 'mise', 'config.toml'),
      '[tools]\nbun = "1"\n',
    );
    renderBaseline(platformAt(home), {});
    expect(read(home, 'mine.toml')).toBe('[tools]\nnode = "22"\n');
    expect(
      readFileSync(join(home, '.config', 'mise', 'config.toml'), 'utf8'),
    ).toBe('[tools]\nbun = "1"\n');
  });

  it('hands what root writes to the account', () => {
    const home = tempHome();
    // The test runs as its own user, so chown to itself is the one chown it may do.
    const rendered = renderBaseline(platformAt(home, { euid: 0 }), {});
    expect(rendered.written.length).toBeGreaterThan(0);
    expect(existsSync(join(confD(home), 'fleet-base', 'mise.toml'))).toBe(true);
  });
});

describe('the assets', () => {
  const layersDir = join(defaultAssetsDir(), 'layers');

  it('holds one valid TOML config per layer', () => {
    expect(readdirSync(layersDir).sort()).toEqual([
      'base.toml',
      'docker.toml',
      'linux.toml',
      'macos-x64.toml',
      'macos.toml',
      'nvidia.toml',
    ]);
    for (const file of readdirSync(layersDir)) {
      expect(
        () => parse(readFileSync(join(layersDir, file), 'utf8')),
        file,
      ).not.toThrow();
    }
  });

  it('keeps one host out of the baseline: no ssh trust, no hub, no fleet host names', () => {
    const all = [
      ...readdirSync(layersDir).map((file) =>
        readFileSync(join(layersDir, file), 'utf8'),
      ),
      readFileSync(
        join(defaultAssetsDir(), 'dotfiles', 'starship.toml'),
        'utf8',
      ),
    ].join('\n');
    expect(all).not.toMatch(
      /authorized_keys|known_hosts|ssh:\/\/|\b(anvil|forge|ember|coal|chisel|hammer)\b|taileb325b/,
    );
    expect(existsSync(join(defaultAssetsDir(), 'dotfiles', 'ssh'))).toBe(false);
  });

  it('declares every whole-file dotfile entry as a symlink, the one kind fleet owns', () => {
    const wholeFile: string[] = [];
    for (const file of readdirSync(layersDir)) {
      const layer = parse(readFileSync(join(layersDir, file), 'utf8')) as Doc;
      for (const [target, entry] of Object.entries(layer.dotfiles ?? {})) {
        const e = entry as Doc;
        if (e.block || e.line || e.merge || e.template) continue;
        wholeFile.push(`${file}: ${target}`);
        expect(e.mode, `${file}: ${target}`).toBe('symlink');
      }
    }
    expect(wholeFile.length).toBeGreaterThanOrEqual(6);
  });

  it('seeds no setting of an operator: no Claude Code or omp config', () => {
    const base = readFileSync(join(layersDir, 'base.toml'), 'utf8');
    expect(base).not.toMatch(/~\/\.(claude|omp)\//);
    expect(existsSync(join(defaultAssetsDir(), 'dotfiles', 'claude'))).toBe(
      false,
    );
    expect(existsSync(join(defaultAssetsDir(), 'dotfiles', 'omp'))).toBe(false);
  });

  it('declares the self-update timer as bootstrap parts on each OS', () => {
    const linux = parse(
      readFileSync(join(layersDir, 'linux.toml'), 'utf8'),
    ) as Doc;
    const service = linux.bootstrap.linux.systemd.units['fleet-update'];
    expect(service.exec_start).toContain(
      'fleet update && fleet apply --upgrade',
    );
    const timer = linux.bootstrap.linux.systemd.units['fleet-update-daily'];
    expect(timer).toMatchObject({ on_calendar: 'daily', unit: 'fleet-update' });
    const macos = parse(
      readFileSync(join(layersDir, 'macos.toml'), 'utf8'),
    ) as Doc;
    const agent = macos.bootstrap.macos.launchd.agents['fleet-update'];
    expect(agent.args.join(' ')).toContain(
      'fleet update && fleet apply --upgrade',
    );
    expect(agent.start_calendar_interval).toBeDefined();
  });

  it('declares the docker layer as the decision says', () => {
    const docker = parse(
      readFileSync(join(layersDir, 'docker.toml'), 'utf8'),
    ) as Doc;
    expect(docker.bootstrap.apt.sources.docker.uris).toBe(
      'https://download.docker.com/linux/ubuntu',
    );
    expect(docker.bootstrap.groups.docker).toBeDefined();
    expect(docker.bootstrap.files['/etc/docker/daemon.json'].notify).toEqual([
      'docker',
    ]);
  });
});
