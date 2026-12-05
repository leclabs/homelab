import { describe, expect, it } from 'vitest';
import type { Check, Job } from '../src/config.ts';
import { pingKey, runChecks } from '../src/run.ts';
import type { Alert } from '../src/types.ts';
import { MemoryKV } from './helpers.ts';

const MIN = 60_000;
const T0 = Date.parse('2026-12-05T10:00:00Z');
const checks: Check[] = [{ name: 'site', url: 'https://site/', below: 400 }];
const jobs: Job[] = [{ name: 'backup', maxAgeMs: 26 * 60 * MIN }];

function world() {
  const kv = new MemoryKV();
  const sent: Alert[] = [];
  let status: number | Error = 200;
  let sendFails = false;
  return {
    kv,
    sent,
    setStatus: (s: number | Error) => {
      status = s;
    },
    failSend: (f: boolean) => {
      sendFails = f;
    },
    tick: (now: number, only: 'checks' | 'jobs' | 'both' = 'both') =>
      runChecks({
        kv,
        now,
        checks: only === 'jobs' ? [] : checks,
        jobs: only === 'checks' ? [] : jobs,
        fetcher: async () => {
          if (status instanceof Error) throw status;
          return new Response(null, { status });
        },
        send: async (alert) => {
          if (sendFails) throw new Error('send refused');
          sent.push(alert);
        },
      }),
  };
}

describe('runChecks, a check', () => {
  it('emails once when it goes down after two failures and once when it recovers', async () => {
    const w = world();
    await w.tick(T0, 'checks');
    w.setStatus(503);
    await w.tick(T0 + 5 * MIN, 'checks');
    expect(w.sent).toEqual([]);
    await w.tick(T0 + 10 * MIN, 'checks');
    expect(w.sent.map((a) => a.subject)).toEqual(['[uptime] DOWN: site']);
    expect(w.sent[0]?.text).toContain('HTTP 503');
    await w.tick(T0 + 15 * MIN, 'checks');
    await w.tick(T0 + 20 * MIN, 'checks');
    expect(w.sent).toHaveLength(1);
    w.setStatus(200);
    await w.tick(T0 + 25 * MIN, 'checks');
    expect(w.sent.map((a) => a.subject)).toEqual([
      '[uptime] DOWN: site',
      '[uptime] RECOVERED: site',
    ]);
    await w.tick(T0 + 30 * MIN, 'checks');
    expect(w.sent).toHaveLength(2);
  });

  it('names a thrown error when there is no status', async () => {
    const w = world();
    w.setStatus(new Error('connection refused'));
    await w.tick(T0, 'checks');
    await w.tick(T0 + 5 * MIN, 'checks');
    expect(w.sent[0]?.text).toContain('error: connection refused');
  });

  it('sends no email and writes nothing while a check stays up', async () => {
    const w = world();
    await w.tick(T0, 'checks');
    const writes = w.kv.puts.length;
    await w.tick(T0 + 5 * MIN, 'checks');
    await w.tick(T0 + 10 * MIN, 'checks');
    expect(w.sent).toEqual([]);
    expect(w.kv.puts).toHaveLength(writes);
  });

  it('does not count a blip: failure, success, failure is not down', async () => {
    const w = world();
    w.setStatus(500);
    await w.tick(T0, 'checks');
    w.setStatus(200);
    await w.tick(T0 + 5 * MIN, 'checks');
    w.setStatus(500);
    await w.tick(T0 + 10 * MIN, 'checks');
    expect(w.sent).toEqual([]);
  });

  it('keeps the change pending when the email fails, and sends it at the next tick', async () => {
    const w = world();
    w.setStatus(500);
    await w.tick(T0, 'checks');
    w.failSend(true);
    await expect(w.tick(T0 + 5 * MIN, 'checks')).rejects.toThrow(
      /failed to settle/,
    );
    expect(w.sent).toEqual([]);
    w.failSend(false);
    await w.tick(T0 + 10 * MIN, 'checks');
    expect(w.sent.map((a) => a.subject)).toEqual(['[uptime] DOWN: site']);
  });
});

describe('runChecks, a job', () => {
  it('emails when no heartbeat arrives within 26 h, and when it arrives again', async () => {
    const w = world();
    await w.kv.put(pingKey('backup'), String(T0));
    await w.tick(T0 + MIN, 'jobs');
    await w.tick(T0 + 26 * 60 * MIN, 'jobs');
    expect(w.sent).toEqual([]);
    await w.tick(T0 + 26 * 60 * MIN + 5 * MIN, 'jobs');
    expect(w.sent.map((a) => a.subject)).toEqual(['[uptime] DOWN: job backup']);
    await w.tick(T0 + 27 * 60 * MIN, 'jobs');
    expect(w.sent).toHaveLength(1);
    await w.kv.put(pingKey('backup'), String(T0 + 27 * 60 * MIN + MIN));
    await w.tick(T0 + 27 * 60 * MIN + 5 * MIN, 'jobs');
    expect(w.sent.map((a) => a.subject)).toEqual([
      '[uptime] DOWN: job backup',
      '[uptime] RECOVERED: job backup',
    ]);
  });

  it('alerts for a job that never pinged, 26 h after the Worker first saw it', async () => {
    const w = world();
    await w.tick(T0, 'jobs');
    await w.tick(T0 + 25 * 60 * MIN, 'jobs');
    expect(w.sent).toEqual([]);
    await w.tick(T0 + 27 * 60 * MIN, 'jobs');
    expect(w.sent).toHaveLength(1);
  });
});
