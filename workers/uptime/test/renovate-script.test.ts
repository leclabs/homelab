// scripts/renovate.sh, run with a stub `docker` that prints a Renovate log and
// exits with a chosen status, and a stub scripts/ping.sh that records its call:
// the heartbeat goes out only when Renovate processed the repository.
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const script = new URL('../../../scripts/renovate.sh', import.meta.url)
  .pathname;

// What Renovate 45 logs when it ends a repository, as JSON lines.
const finished = (fields: Record<string, unknown>) =>
  JSON.stringify({
    name: 'renovate',
    level: 30,
    repository: 'leclabs/homelab',
    ...fields,
    msg: 'Repository finished',
  });
const processed = finished({
  cloned: true,
  result: 'done',
  status: 'onboarded',
  enabled: true,
  onboarded: true,
  exitCode: 0,
});
const skipped = finished({
  cloned: true,
  result: 'disabled-no-config',
  status: 'disabled',
  enabled: false,
  exitCode: 0,
});
const failed = finished({
  cloned: true,
  result: 'unknown-error',
  status: 'unknown',
  exitCode: 0,
});
const started = JSON.stringify({ name: 'renovate', msg: 'Renovate started' });

describe('scripts/renovate.sh', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'renovate-script-'));
    mkdirSync(join(dir, 'scripts'));
    mkdirSync(join(dir, 'bin'));
    copyFileSync(script, join(dir, 'scripts/renovate.sh'));
    writeFileSync(
      join(dir, 'scripts/ping.sh'),
      '#!/bin/sh\necho "$1" >>"$PWD/pinged"\n',
    );
    writeFileSync(
      join(dir, 'bin/docker'),
      // biome-ignore lint/suspicious/noTemplateCurlyInString: a shell parameter expansion in the stub script
      '#!/bin/sh\ncat "$STUB_LOG"\nexit "${STUB_EXIT:-0}"\n',
    );
    chmodSync(join(dir, 'bin/docker'), 0o755);
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const run = (lines: string[], exit = 0) => {
    const log = join(dir, 'stub.log');
    writeFileSync(log, `${lines.join('\n')}\n`);
    const result = spawnSync('sh', ['scripts/renovate.sh'], {
      cwd: dir,
      encoding: 'utf8',
      env: {
        PATH: `${join(dir, 'bin')}:${process.env.PATH}`,
        RENOVATE_TOKEN: 'stub',
        STUB_LOG: log,
        STUB_EXIT: String(exit),
      },
    });
    return {
      status: result.status,
      stdout: result.stdout,
      stderr: result.stderr,
      pinged: existsSync(join(dir, 'pinged'))
        ? readFileSync(join(dir, 'pinged'), 'utf8').trim()
        : null,
    };
  };

  it('pings the job renovate when the repository was processed, and prints the log', () => {
    const result = run([started, processed]);
    expect(result.status).toBe(0);
    expect(result.pinged).toBe('renovate');
    expect(result.stdout).toContain('Renovate started');
    expect(result.stdout).toContain(processed);
  });

  it('does not ping and fails when the repository was skipped for want of a config', () => {
    const result = run([started, skipped]);
    expect(result.status).not.toBe(0);
    expect(result.pinged).toBeNull();
    expect(result.stdout).toContain(skipped);
  });

  it('does not ping and fails when the repository run did not end done', () => {
    const result = run([started, failed]);
    expect(result.status).not.toBe(0);
    expect(result.pinged).toBeNull();
  });

  it('does not ping and fails when no Repository finished line was logged', () => {
    const result = run([started]);
    expect(result.status).not.toBe(0);
    expect(result.pinged).toBeNull();
  });

  it('does not ping and fails when more than one Repository finished line was logged', () => {
    const result = run([started, processed, processed]);
    expect(result.status).not.toBe(0);
    expect(result.pinged).toBeNull();
  });

  it('fails with the container’s exit code and no ping, whatever the log says', () => {
    const result = run([started, processed], 7);
    expect(result.status).toBe(7);
    expect(result.pinged).toBeNull();
  });

  it('still succeeds when the heartbeat ping fails', () => {
    writeFileSync(join(dir, 'scripts/ping.sh'), '#!/bin/sh\nexit 1\n');
    const result = run([started, processed]);
    expect(result.status).toBe(0);
    expect(result.stderr).toContain('heartbeat ping failed');
  });
});
