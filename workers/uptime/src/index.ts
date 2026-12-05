// Worker `uptime` (design/decisions/0012): a cron probes the public names and
// reads the heartbeats; `POST /ping/<job>` records a signed heartbeat.

import { EmailMessage } from 'cloudflare:email';
import { JOBS } from './config.ts';
import { buildMime } from './email.ts';
import { importPublicKey, verifyPing } from './ping-auth.ts';
import { pingKey, runChecks } from './run.ts';
import type { Alert, Env } from './types.ts';

async function handlePing(request: Request, env: Env): Promise<Response> {
  const match = /^\/ping\/([^/]+)$/.exec(new URL(request.url).pathname);
  if (!match) return new Response('not found', { status: 404 });
  const job = decodeURIComponent(match[1] ?? '');
  if (request.method !== 'POST') {
    return new Response('method not allowed', {
      status: 405,
      headers: { allow: 'POST' },
    });
  }
  const verdict = await verifyPing({
    job,
    timestamp: request.headers.get('x-ping-timestamp'),
    signature: request.headers.get('x-ping-signature'),
    publicKey: await importPublicKey(env.PING_PUBLIC_KEY),
    nowMs: Date.now(),
    seen: env.STATE,
  });
  if (!verdict.ok) {
    return new Response(`unauthorized: ${verdict.reason}`, { status: 401 });
  }
  if (!JOBS.some((j) => j.name === job)) {
    return new Response('unknown job', { status: 404 });
  }
  // The heartbeat is the signed timestamp, so it can only move forward to a
  // time a job signed, never to when a request arrived.
  const signedAt = String(
    Number(request.headers.get('x-ping-timestamp')) * 1000,
  );
  const last = Number(await env.STATE.get(pingKey(job)));
  if (!(last >= Number(signedAt))) {
    await env.STATE.put(pingKey(job), signedAt);
  }
  return new Response(null, { status: 204 });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    return handlePing(request, env);
  },

  async scheduled(
    _controller: unknown,
    env: Env,
    _ctx: unknown,
  ): Promise<void> {
    const send = async (alert: Alert) => {
      const raw = buildMime({
        from: env.ALERT_FROM,
        to: env.ALERT_TO,
        alert,
        date: new Date(),
        messageId: `${crypto.randomUUID()}@leclabs.ai`,
      });
      await env.ALERTS.send(
        new EmailMessage(env.ALERT_FROM, env.ALERT_TO, raw),
      );
    };
    await runChecks({
      kv: env.STATE,
      send,
      fetcher: (url, init) => fetch(url, init),
      now: Date.now(),
    });
  },
};
