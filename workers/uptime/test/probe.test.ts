import { describe, expect, it } from 'vitest';
import { probe } from '../src/probe.ts';

const site = { name: 's', url: 'https://s/', below: 400 };
const health = { name: 'h', url: 'https://h/', below: 300 };
const answer = (status: number) => async () => new Response(null, { status });

describe('probe', () => {
  it.each([200, 204, 301, 302, 308])(
    'counts %i as up for 2xx-3xx',
    async (s) => {
      expect((await probe(site, answer(s), 1000)).ok).toBe(true);
    },
  );

  it.each([199, 400, 404, 500, 502])(
    'counts %i as down for 2xx-3xx',
    async (s) => {
      expect((await probe(site, answer(s), 1000)).ok).toBe(false);
    },
  );

  it('counts a redirect as down where only 2xx passes', async () => {
    expect((await probe(health, answer(200), 1000)).ok).toBe(true);
    expect((await probe(health, answer(302), 1000)).ok).toBe(false);
  });

  it('does not follow redirects', async () => {
    let init: RequestInit | undefined;
    await probe(
      site,
      async (_url, i) => {
        init = i;
        return new Response(null, { status: 301 });
      },
      1000,
    );
    expect(init?.redirect).toBe('manual');
  });

  it('reports the status observed', async () => {
    expect(await probe(site, answer(502), 1000)).toEqual({
      ok: false,
      detail: 'HTTP 502',
    });
  });

  it('reports a thrown error', async () => {
    const result = await probe(
      site,
      async () => {
        throw new TypeError('fetch failed');
      },
      1000,
    );
    expect(result).toEqual({ ok: false, detail: 'error: fetch failed' });
  });

  it('gives up on a request that does not answer in time', async () => {
    const hang = (_url: string, init: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener('abort', () =>
          reject(init.signal?.reason),
        );
      });
    const result = await probe(site, hang, 20);
    expect(result.ok).toBe(false);
    expect(result.detail).toContain('no answer within');
  });
});
