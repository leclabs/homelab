// The slice of the Workers runtime this Worker touches, declared here so the
// logic runs under plain vitest with no runtime types.

import type { webcrypto } from 'node:crypto';

export type CryptoKey = webcrypto.CryptoKey;

export interface KV {
  get(key: string): Promise<string | null>;
  put(
    key: string,
    value: string,
    options?: { expirationTtl?: number },
  ): Promise<void>;
}

/** The `send_email` binding `ALERTS`; `send` takes an `EmailMessage`. */
export interface Mailer {
  send(message: unknown): Promise<void>;
}

export interface Env {
  STATE: KV;
  ALERTS: Mailer;
  /** The Ed25519 public key that verifies heartbeats, raw 32 bytes in base64. */
  PING_PUBLIC_KEY: string;
  ALERT_FROM: string;
  ALERT_TO: string;
}

/** An alert to deliver: what changed and what was observed. */
export interface Alert {
  subject: string;
  text: string;
}

export type Send = (alert: Alert) => Promise<void>;
