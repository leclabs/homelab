// Heartbeat authentication with no shared secret: the job signs
// `uptime-ping\n<job>\n<unix seconds>` with an Ed25519 private key, the Worker
// verifies with the public key. A timestamp more than PING_WINDOW_S from the
// Worker's clock, or one already used for the job, is refused.

import { PING_WINDOW_S } from './config.ts';
import type { CryptoKey, KV } from './types.ts';

export type Verdict =
  | { ok: true }
  | { ok: false; reason: 'timestamp' | 'stale' | 'signature' | 'replay' };

export const pingMessage = (job: string, timestamp: string): string =>
  `uptime-ping\n${job}\n${timestamp}`;

function fromBase64(text: string): Uint8Array<ArrayBuffer> | undefined {
  try {
    const binary = atob(text.trim());
    return Uint8Array.from(binary, (c) => c.charCodeAt(0));
  } catch {
    return undefined;
  }
}

export async function importPublicKey(rawBase64: string): Promise<CryptoKey> {
  const raw = fromBase64(rawBase64);
  if (raw?.length !== 32) {
    throw new Error(
      'PING_PUBLIC_KEY is not a raw 32-byte Ed25519 key in base64',
    );
  }
  return crypto.subtle.importKey('raw', raw, 'Ed25519', false, ['verify']);
}

/** A replay is remembered a little past the window in which it could pass. */
const REPLAY_TTL_S = PING_WINDOW_S * 2 + 60;

export async function verifyPing(args: {
  job: string;
  timestamp: string | null;
  signature: string | null;
  publicKey: CryptoKey;
  nowMs: number;
  seen: KV;
}): Promise<Verdict> {
  const { job, timestamp, signature, publicKey, nowMs, seen } = args;
  if (timestamp === null || !/^\d{1,12}$/.test(timestamp)) {
    return { ok: false, reason: 'timestamp' };
  }
  if (Math.abs(nowMs / 1000 - Number(timestamp)) > PING_WINDOW_S) {
    return { ok: false, reason: 'stale' };
  }
  const sig = signature === null ? undefined : fromBase64(signature);
  const valid =
    sig !== undefined &&
    (await crypto.subtle.verify(
      'Ed25519',
      publicKey,
      sig,
      new TextEncoder().encode(pingMessage(job, timestamp)),
    ));
  if (!valid) return { ok: false, reason: 'signature' };
  // After the signature: only a signed ping may take a replay slot.
  const key = `replay:${job}:${timestamp}`;
  if ((await seen.get(key)) !== null) return { ok: false, reason: 'replay' };
  await seen.put(key, '1', { expirationTtl: REPLAY_TTL_S });
  return { ok: true };
}
