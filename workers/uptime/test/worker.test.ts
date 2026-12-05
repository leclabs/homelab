import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryKV, keyPair, sign } from './helpers.ts';

class EmailMessage {
  constructor(
    readonly from: string,
    readonly to: string,
    readonly raw: string,
  ) {}
}
vi.mock('cloudflare:email', () => ({ EmailMessage }));

const { default: worker } = await import('../src/index.ts');

async function setup() {
  const pair = await keyPair();
  const sent: EmailMessage[] = [];
  const env = {
    STATE: new MemoryKV(),
    ALERTS: {
      send: async (m: unknown) => {
        sent.push(m as EmailMessage);
      },
    },
    PING_PUBLIC_KEY: pair.publicKeyBase64,
    ALERT_FROM: 'alerts@leclabs.ai',
    ALERT_TO: 'lance.caraccioli@gmail.com',
  };
  return { pair, env, sent };
}

const ping = async (
  w: Awaited<ReturnType<typeof setup>>,
  job: string,
  headers: Record<string, string>,
  method = 'POST',
) =>
  worker.fetch(
    new Request(`https://uptime.leclabs.ai/ping/${job}`, { method, headers }),
    w.env,
  );

async function signed(w: Awaited<ReturnType<typeof setup>>, job: string) {
  const timestamp = String(Math.floor(Date.now() / 1000));
  return {
    'x-ping-timestamp': timestamp,
    'x-ping-signature': await sign(w.pair.privateKey, job, timestamp),
  };
}

describe('POST /ping/<job>', () => {
  let w: Awaited<ReturnType<typeof setup>>;
  beforeEach(async () => {
    w = await setup();
  });

  it('answers 204 to a signed ping and records the heartbeat', async () => {
    const res = await ping(w, 'backup', await signed(w, 'backup'));
    expect(res.status).toBe(204);
    expect(Number(w.env.STATE.data.get('ping:backup'))).toBeGreaterThan(0);
  });

  it('answers 204 to a signed ping of the job renovate and records it', async () => {
    const res = await ping(w, 'renovate', await signed(w, 'renovate'));
    expect(res.status).toBe(204);
    expect(Number(w.env.STATE.data.get('ping:renovate'))).toBeGreaterThan(0);
  });

  it('records the signed timestamp as the heartbeat, not the arrival time', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const signedAt = Math.floor(Date.now() / 1000);
      const headers = await signed(w, 'backup');
      vi.setSystemTime(Date.now() + 120_000);
      expect((await ping(w, 'backup', headers)).status).toBe(204);
      expect(w.env.STATE.data.get('ping:backup')).toBe(String(signedAt * 1000));
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not move the heartbeat on a replay, nor back to an older signed time', async () => {
    const now = Math.floor(Date.now() / 1000);
    const sign1 = async (ts: number) => ({
      'x-ping-timestamp': String(ts),
      'x-ping-signature': await sign(w.pair.privateKey, 'backup', String(ts)),
    });
    const newer = await sign1(now);
    expect((await ping(w, 'backup', newer)).status).toBe(204);
    expect((await ping(w, 'backup', newer)).status).toBe(401);
    expect((await ping(w, 'backup', await sign1(now - 60))).status).toBe(204);
    expect(w.env.STATE.data.get('ping:backup')).toBe(String(now * 1000));
  });

  it('answers 401 to an unsigned ping and records nothing', async () => {
    const res = await ping(w, 'backup', {});
    expect(res.status).toBe(401);
    expect(w.env.STATE.data.has('ping:backup')).toBe(false);
  });

  it('answers 401 to a signature made with another key', async () => {
    const other = await keyPair();
    const timestamp = String(Math.floor(Date.now() / 1000));
    const res = await ping(w, 'backup', {
      'x-ping-timestamp': timestamp,
      'x-ping-signature': await sign(other.privateKey, 'backup', timestamp),
    });
    expect(res.status).toBe(401);
  });

  it('answers 401 to a stale ping and to a replayed one', async () => {
    const old = String(Math.floor(Date.now() / 1000) - 600);
    const stale = await ping(w, 'backup', {
      'x-ping-timestamp': old,
      'x-ping-signature': await sign(w.pair.privateKey, 'backup', old),
    });
    expect(stale.status).toBe(401);
    const headers = await signed(w, 'backup');
    expect((await ping(w, 'backup', headers)).status).toBe(204);
    expect((await ping(w, 'backup', headers)).status).toBe(401);
  });

  it('answers 404 to a signed ping for a job it does not know', async () => {
    const res = await ping(w, 'nightly', await signed(w, 'nightly'));
    expect(res.status).toBe(404);
    expect(w.env.STATE.data.has('ping:nightly')).toBe(false);
  });

  it('answers 405 to a GET and 404 to any other path', async () => {
    expect((await ping(w, 'backup', {}, 'GET')).status).toBe(405);
    const res = await worker.fetch(
      new Request('https://uptime.leclabs.ai/'),
      w.env,
    );
    expect(res.status).toBe(404);
  });
});

describe('scheduled', () => {
  it('emails the alert as a message from ALERT_FROM to ALERT_TO when a check goes down', async () => {
    const w = await setup();
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(null, { status: 502 })) as typeof fetch;
    try {
      await worker.scheduled(undefined, w.env, undefined);
      expect(w.sent).toEqual([]);
      await worker.scheduled(undefined, w.env, undefined);
    } finally {
      globalThis.fetch = realFetch;
    }
    // Four checks, each down after two failed ticks.
    expect(w.sent).toHaveLength(4);
    const first = w.sent[0];
    expect(first?.from).toBe('alerts@leclabs.ai');
    expect(first?.to).toBe('lance.caraccioli@gmail.com');
    expect(first?.raw).toContain('Subject: [uptime] DOWN: ');
  });
});
