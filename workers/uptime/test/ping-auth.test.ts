import { describe, expect, it } from 'vitest';
import { importPublicKey, verifyPing } from '../src/ping-auth.ts';
import { keyPair, MemoryKV, sign } from './helpers.ts';

const NOW = Date.parse('2026-12-05T10:00:00Z');
const ts = (offsetS = 0) => String(NOW / 1000 + offsetS);

async function setup() {
  const pair = await keyPair();
  return {
    pair,
    publicKey: await importPublicKey(pair.publicKeyBase64),
    seen: new MemoryKV(),
  };
}

describe('verifyPing', () => {
  it('accepts a ping signed by the private key', async () => {
    const { pair, publicKey, seen } = await setup();
    const timestamp = ts();
    const verdict = await verifyPing({
      job: 'backup',
      timestamp,
      signature: await sign(pair.privateKey, 'backup', timestamp),
      publicKey,
      nowMs: NOW,
      seen,
    });
    expect(verdict).toEqual({ ok: true });
  });

  it('rejects a signature made with another key', async () => {
    const { publicKey, seen } = await setup();
    const other = await keyPair();
    const timestamp = ts();
    const verdict = await verifyPing({
      job: 'backup',
      timestamp,
      signature: await sign(other.privateKey, 'backup', timestamp),
      publicKey,
      nowMs: NOW,
      seen,
    });
    expect(verdict).toEqual({ ok: false, reason: 'signature' });
  });

  it('rejects a signature made for another job', async () => {
    const { pair, publicKey, seen } = await setup();
    const timestamp = ts();
    const verdict = await verifyPing({
      job: 'backup',
      timestamp,
      signature: await sign(pair.privateKey, 'other', timestamp),
      publicKey,
      nowMs: NOW,
      seen,
    });
    expect(verdict).toEqual({ ok: false, reason: 'signature' });
  });

  it.each([null, '', '!!!', 'AAAA'])(
    'rejects the signature %j',
    async (signature) => {
      const { publicKey, seen } = await setup();
      const verdict = await verifyPing({
        job: 'backup',
        timestamp: ts(),
        signature,
        publicKey,
        nowMs: NOW,
        seen,
      });
      expect(verdict).toEqual({ ok: false, reason: 'signature' });
    },
  );

  it('rejects a timestamp older than 5 minutes, though correctly signed', async () => {
    const { pair, publicKey, seen } = await setup();
    const timestamp = ts(-301);
    const verdict = await verifyPing({
      job: 'backup',
      timestamp,
      signature: await sign(pair.privateKey, 'backup', timestamp),
      publicKey,
      nowMs: NOW,
      seen,
    });
    expect(verdict).toEqual({ ok: false, reason: 'stale' });
  });

  it('accepts a timestamp 5 minutes old', async () => {
    const { pair, publicKey, seen } = await setup();
    const timestamp = ts(-300);
    const verdict = await verifyPing({
      job: 'backup',
      timestamp,
      signature: await sign(pair.privateKey, 'backup', timestamp),
      publicKey,
      nowMs: NOW,
      seen,
    });
    expect(verdict).toEqual({ ok: true });
  });

  it('rejects a timestamp more than 5 minutes ahead', async () => {
    const { pair, publicKey, seen } = await setup();
    const timestamp = ts(301);
    const verdict = await verifyPing({
      job: 'backup',
      timestamp,
      signature: await sign(pair.privateKey, 'backup', timestamp),
      publicKey,
      nowMs: NOW,
      seen,
    });
    expect(verdict).toEqual({ ok: false, reason: 'stale' });
  });

  it.each([null, '', 'yesterday', '1e9', '-5'])(
    'rejects the timestamp %j',
    async (timestamp) => {
      const { pair, publicKey, seen } = await setup();
      const verdict = await verifyPing({
        job: 'backup',
        timestamp,
        signature: await sign(pair.privateKey, 'backup', timestamp ?? ''),
        publicKey,
        nowMs: NOW,
        seen,
      });
      expect(verdict).toEqual({ ok: false, reason: 'timestamp' });
    },
  );

  it('rejects the same signed ping used twice', async () => {
    const { pair, publicKey, seen } = await setup();
    const timestamp = ts();
    const args = {
      job: 'backup',
      timestamp,
      signature: await sign(pair.privateKey, 'backup', timestamp),
      publicKey,
      nowMs: NOW,
      seen,
    };
    expect(await verifyPing(args)).toEqual({ ok: true });
    expect(await verifyPing(args)).toEqual({ ok: false, reason: 'replay' });
  });

  it('takes no replay slot for a ping that fails verification', async () => {
    const { pair, publicKey, seen } = await setup();
    const timestamp = ts();
    const bad = await verifyPing({
      job: 'backup',
      timestamp,
      signature: 'AAAA',
      publicKey,
      nowMs: NOW,
      seen,
    });
    expect(bad.ok).toBe(false);
    expect(seen.puts).toEqual([]);
    const good = await verifyPing({
      job: 'backup',
      timestamp,
      signature: await sign(pair.privateKey, 'backup', timestamp),
      publicKey,
      nowMs: NOW,
      seen,
    });
    expect(good).toEqual({ ok: true });
  });

  it('remembers a used ping past the window in which it could pass again', async () => {
    const { pair, publicKey, seen } = await setup();
    const timestamp = ts();
    await verifyPing({
      job: 'backup',
      timestamp,
      signature: await sign(pair.privateKey, 'backup', timestamp),
      publicKey,
      nowMs: NOW,
      seen,
    });
    // The ping passes until timestamp + 300 s; the memory outlives it.
    expect(seen.puts[0]?.ttl).toBeGreaterThanOrEqual(600);
  });
});

describe('importPublicKey', () => {
  it('refuses a key that is not 32 raw bytes in base64', async () => {
    await expect(importPublicKey('AAAA')).rejects.toThrow(/32-byte/);
    await expect(importPublicKey('not base64!')).rejects.toThrow(/32-byte/);
  });
});
