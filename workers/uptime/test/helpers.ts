import type { CryptoKey, KV } from '../src/types.ts';

/** An in-memory KV that records every write and honours nothing else. */
export class MemoryKV implements KV {
  readonly data = new Map<string, string>();
  readonly puts: { key: string; value: string; ttl?: number }[] = [];

  async get(key: string): Promise<string | null> {
    return this.data.get(key) ?? null;
  }

  async put(
    key: string,
    value: string,
    options?: { expirationTtl?: number },
  ): Promise<void> {
    this.data.set(key, value);
    this.puts.push({ key, value, ttl: options?.expirationTtl });
  }
}

/** An Ed25519 pair: the public key raw in base64, as PING_PUBLIC_KEY holds it. */
export async function keyPair() {
  const pair = (await crypto.subtle.generateKey('Ed25519', true, [
    'sign',
    'verify',
  ])) as { publicKey: CryptoKey; privateKey: CryptoKey };
  const raw = new Uint8Array(
    await crypto.subtle.exportKey('raw', pair.publicKey),
  );
  return {
    privateKey: pair.privateKey,
    publicKeyBase64: btoa(String.fromCharCode(...raw)),
  };
}

export async function sign(
  privateKey: CryptoKey,
  job: string,
  timestamp: string,
): Promise<string> {
  const message = new TextEncoder().encode(`uptime-ping\n${job}\n${timestamp}`);
  const sig = new Uint8Array(
    await crypto.subtle.sign('Ed25519', privateKey, message),
  );
  return btoa(String.fromCharCode(...sig));
}
