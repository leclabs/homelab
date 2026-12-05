import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { defaultAssetsDir, renderBaseline } from '../src/baseline';
import { ownedPaths, saveReplaced } from '../src/takeover';
import { platformAt, tempHome } from './helpers';

const NOW = new Date('2026-12-05T04:40:07.123Z');

function owned(home: string, over = {}, host = {}) {
  return ownedPaths(platformAt(home, over), host);
}

describe('the paths fleet owns', () => {
  it('are the files the baseline links, not the files it edits', () => {
    const home = tempHome();
    const targets = owned(home).map((o) => o.target.slice(home.length + 1));
    expect(targets.sort()).toEqual([
      '.config/atuin/config.toml',
      '.config/ghostty/config.ghostty',
      '.config/ghostty/themes/LexDark',
      '.config/ghostty/themes/LexLight',
      '.config/git/config',
      '.config/starship.toml',
    ]);
  });

  it('point at the fleet file each link is made to', () => {
    const home = tempHome();
    const git = owned(home).find((o) =>
      o.target.endsWith('.config/git/config'),
    );
    expect(git?.source).toBe(
      join(
        home,
        '.config',
        'mise',
        'conf.d',
        'fleet-base',
        'dotfiles',
        'git',
        'config',
      ),
    );
  });

  it('do not include the shell startup files, which fleet edits in blocks', () => {
    const targets = owned(tempHome()).map((o) => o.target);
    expect(targets.some((t) => /\.(zshrc|zshenv|zprofile)$/.test(t))).toBe(
      false,
    );
  });

  it("are every one listed in the README, with where the user's own settings go", () => {
    const readme = readFileSync(
      new URL('../README.md', import.meta.url),
      'utf8',
    );
    const home = tempHome();
    for (const { target } of owned(
      home,
      {},
      { layers: ['docker', 'nvidia'] },
    )) {
      expect(readme, target).toContain(`~/${target.slice(home.length + 1)}`);
    }
    expect(readme).toContain('~/.gitconfig');
  });

  it('are only links: an entry of any other mode owns nothing', () => {
    const assets = mkdtempSync(join(tmpdir(), 'fleet-assets-'));
    try {
      cpSync(defaultAssetsDir(), assets, { recursive: true });
      const base = join(assets, 'layers', 'base.toml');
      const text = readFileSync(base, 'utf8');
      const changed = text
        .replaceAll('mode = "symlink" }', 'mode = "copy" }')
        .concat(
          '\n"~/.config/a" = { source = "dotfiles/git/config" }\n"~/.config/b" = { source = "dotfiles/git/config", mode = "symlink-each" }\n',
        );
      expect(changed).not.toBe(text);
      writeFileSync(base, changed);
      expect(ownedPaths(platformAt(tempHome()), {}, assets)).toEqual([]);
    } finally {
      rmSync(assets, { recursive: true, force: true });
    }
  });

  it('are the same on every OS and layer set', () => {
    const home = tempHome();
    const mac = owned(home, { os: 'macos', arch: 'x64' });
    const linux = owned(home, {}, { layers: ['docker', 'nvidia'] });
    expect(mac.map((o) => o.target)).toEqual(linux.map((o) => o.target));
  });
});

describe('saving what fleet replaces', () => {
  function setup() {
    const home = tempHome();
    const platform = platformAt(home);
    const paths = ownedPaths(platform, {});
    return { home, platform, paths };
  }

  it('copies a file the user holds where a link goes, at its path under the home', () => {
    const { home, platform, paths } = setup();
    mkdirSync(join(home, '.config', 'git'), { recursive: true });
    writeFileSync(join(home, '.config', 'git', 'config'), 'mine');
    const saved = saveReplaced(platform, paths, { now: NOW });
    expect(saved).toEqual([
      {
        target: join(home, '.config', 'git', 'config'),
        backup: join(
          home,
          '.local/share/fleet/backups/2026-12-05T04-40-07Z/.config/git/config',
        ),
      },
    ]);
    expect(readFileSync(saved[0]?.backup ?? '', 'utf8')).toBe('mine');
    // The original stays until mise replaces it.
    expect(readFileSync(join(home, '.config', 'git', 'config'), 'utf8')).toBe(
      'mine',
    );
  });

  it('saves a directory whole, and a link that points elsewhere as that link', () => {
    const { home, platform, paths } = setup();
    mkdirSync(join(home, '.config', 'ghostty', 'themes', 'LexDark'), {
      recursive: true,
    });
    writeFileSync(
      join(home, '.config', 'ghostty', 'themes', 'LexDark', 'x'),
      'dir',
    );
    symlinkSync('/etc/hostname', join(home, '.config', 'starship.toml'));
    const saved = saveReplaced(platform, paths, { now: NOW });
    const byTarget = Object.fromEntries(
      saved.map((s) => [s.target.slice(home.length + 1), s.backup]),
    );
    expect(
      readFileSync(
        join(byTarget['.config/ghostty/themes/LexDark'] ?? '', 'x'),
        'utf8',
      ),
    ).toBe('dir');
    const link = byTarget['.config/starship.toml'] ?? '';
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    expect(readlinkSync(link)).toBe('/etc/hostname');
  });

  it('saves a link whose target is gone as that link, every owned path of a home', () => {
    const { platform, paths } = setup();
    for (const [i, { target }] of paths.entries()) {
      mkdirSync(dirname(target), { recursive: true });
      symlinkSync(`/nonexistent/removed-${i}`, target);
    }
    const saved = saveReplaced(platform, paths, { now: NOW });
    expect(saved).toHaveLength(paths.length);
    for (const [i, { backup }] of saved.entries()) {
      expect(lstatSync(backup).isSymbolicLink()).toBe(true);
      expect(readlinkSync(backup)).toBe(`/nonexistent/removed-${i}`);
    }
    // The links stay until mise replaces them.
    for (const { target } of paths) {
      expect(lstatSync(target).isSymbolicLink()).toBe(true);
    }
  });

  it("saves nothing where the user holds nothing, or the link is already fleet's", () => {
    const { home, platform, paths } = setup();
    expect(saveReplaced(platform, paths, { now: NOW })).toEqual([]);
    renderBaseline(platform, {});
    const git = paths.find((p) => p.target.endsWith('.config/git/config'));
    mkdirSync(join(home, '.config', 'git'), { recursive: true });
    symlinkSync(git?.source ?? '', git?.target ?? '');
    expect(saveReplaced(platform, paths, { now: NOW })).toEqual([]);
    expect(existsSync(join(home, '.local', 'share', 'fleet'))).toBe(false);
  });

  it('only reports on a dry run', () => {
    const { home, platform, paths } = setup();
    mkdirSync(join(home, '.config', 'git'), { recursive: true });
    writeFileSync(join(home, '.config', 'git', 'config'), 'mine');
    const saved = saveReplaced(platform, paths, { now: NOW, dryRun: true });
    expect(saved).toHaveLength(1);
    expect(existsSync(saved[0]?.backup ?? '')).toBe(false);
  });
});
