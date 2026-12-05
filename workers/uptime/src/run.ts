// The cron's work: probe each check, read each job's last heartbeat, move each
// to its next state, and send the alert a change calls for.
//
// An alert is sent before its state is written, so a failed send leaves the
// change undetected and the next tick finds it again.

import {
  CHECKS,
  type Check,
  FAILURES_TO_DOWN,
  JOBS,
  type Job,
  PROBE_TIMEOUT_MS,
} from './config.ts';
import { type Fetch, probe } from './probe.ts';
import {
  type CheckState,
  type JobState,
  evaluateCheck,
  evaluateJob,
} from './state.ts';
import type { KV, Send } from './types.ts';

export interface Deps {
  kv: KV;
  send: Send;
  fetcher: Fetch;
  now: number;
  checks?: readonly Check[];
  jobs?: readonly Job[];
}

export const checkKey = (name: string) => `check:${name}`;
export const jobKey = (name: string) => `job:${name}`;
export const pingKey = (name: string) => `ping:${name}`;

async function load<T>(kv: KV, key: string): Promise<T | undefined> {
  const raw = await kv.get(key);
  return raw === null ? undefined : (JSON.parse(raw) as T);
}

/** Alert, then persist; a state equal to the stored one is not written. */
async function settle<S>(
  deps: Deps,
  key: string,
  prev: S | undefined,
  next: S,
  alert: Parameters<Send>[0] | undefined,
): Promise<void> {
  if (alert) await deps.send(alert);
  if (JSON.stringify(prev) !== JSON.stringify(next)) {
    await deps.kv.put(key, JSON.stringify(next));
  }
}

export async function runChecks(deps: Deps): Promise<void> {
  const { kv, now } = deps;
  const settled = await Promise.allSettled([
    ...(deps.checks ?? CHECKS).map(async (check) => {
      const [prev, outcome] = await Promise.all([
        load<CheckState>(kv, checkKey(check.name)),
        probe(check, deps.fetcher, PROBE_TIMEOUT_MS),
      ]);
      const { next, alert } = evaluateCheck(
        prev,
        outcome,
        now,
        check,
        FAILURES_TO_DOWN,
      );
      await settle(deps, checkKey(check.name), prev, next, alert);
    }),
    ...(deps.jobs ?? JOBS).map(async (job) => {
      const [prev, last] = await Promise.all([
        load<JobState>(kv, jobKey(job.name)),
        kv.get(pingKey(job.name)),
      ]);
      const { next, alert } = evaluateJob(
        prev,
        last === null ? undefined : Number(last),
        now,
        job,
      );
      await settle(deps, jobKey(job.name), prev, next, alert);
    }),
  ]);
  // One failing item (a failed send) does not stop the rest; surface it after.
  const failures = settled.filter((r) => r.status === 'rejected');
  if (failures.length > 0) {
    throw new AggregateError(
      failures.map((f) => f.reason),
      `${failures.length} of ${settled.length} checks failed to settle`,
    );
  }
}
