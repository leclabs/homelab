// State transitions, pure: the previous state and one observation in, the next
// state and the alert the change calls for (none when nothing changed) out.

import type { Alert } from './types.ts';

export type Status = 'up' | 'down';

export interface CheckState {
  status: Status;
  /** Consecutive failed probes; 0 while up and passing. */
  failures: number;
  /** When the status last changed, epoch ms. */
  since: number;
}

export interface JobState {
  status: Status;
  since: number;
  /** When the Worker first saw the job, epoch ms: the clock of a job that has never pinged. */
  firstSeen: number;
}

export interface Transition<S> {
  next: S;
  alert?: Alert;
}

export interface Outcome {
  ok: boolean;
  /** The observed status or error. */
  detail: string;
}

const iso = (ms: number) => new Date(ms).toISOString();

function duration(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} h ${minutes % 60} min`;
  return `${Math.floor(hours / 24)} d ${hours % 24} h`;
}

/**
 * up -> down after `threshold` consecutive failures; down -> up after one
 * success. A check never seen before starts up.
 */
export function evaluateCheck(
  prev: CheckState | undefined,
  outcome: Outcome,
  now: number,
  target: { name: string; url: string },
  threshold: number,
): Transition<CheckState> {
  const cur: CheckState = prev ?? { status: 'up', failures: 0, since: now };
  if (outcome.ok) {
    if (cur.status === 'down') {
      return {
        next: { status: 'up', failures: 0, since: now },
        alert: {
          subject: `[uptime] RECOVERED: ${target.name}`,
          text: `${target.name} is back up.\n\nURL: ${target.url}\nObserved: ${outcome.detail}\nDown since: ${iso(cur.since)} (${duration(now - cur.since)})\nRecovered: ${iso(now)}\n`,
        },
      };
    }
    return { next: { ...cur, failures: 0 } };
  }
  if (cur.status === 'down') return { next: cur };
  const failures = cur.failures + 1;
  if (failures >= threshold) {
    return {
      next: { status: 'down', failures, since: now },
      alert: {
        subject: `[uptime] DOWN: ${target.name}`,
        text: `${target.name} is down: ${failures} consecutive failed checks.\n\nURL: ${target.url}\nObserved: ${outcome.detail}\nAt: ${iso(now)}\n`,
      },
    };
  }
  return { next: { ...cur, failures } };
}

/**
 * A job is down once its last heartbeat (or, for a job that never pinged, its
 * first sighting) is older than `maxAgeMs`, and up again at the next
 * heartbeat.
 */
export function evaluateJob(
  prev: JobState | undefined,
  lastPing: number | undefined,
  now: number,
  job: { name: string; maxAgeMs: number },
): Transition<JobState> {
  const cur: JobState = prev ?? { status: 'up', since: now, firstSeen: now };
  const reference = lastPing ?? cur.firstSeen;
  const overdue = now - reference > job.maxAgeMs;
  const limit = duration(job.maxAgeMs);
  const last =
    lastPing === undefined
      ? `no heartbeat since the Worker first saw the job at ${iso(cur.firstSeen)}`
      : `last heartbeat ${iso(lastPing)}`;
  if (overdue && cur.status === 'up') {
    return {
      next: { ...cur, status: 'down', since: now },
      alert: {
        subject: `[uptime] DOWN: job ${job.name}`,
        text: `Job ${job.name} has not checked in within ${limit}.\n\nObserved: ${last}\nAt: ${iso(now)}\n`,
      },
    };
  }
  if (!overdue && cur.status === 'down') {
    return {
      next: { ...cur, status: 'up', since: now },
      alert: {
        subject: `[uptime] RECOVERED: job ${job.name}`,
        text: `Job ${job.name} checked in again.\n\nObserved: ${last}\nDown since: ${iso(cur.since)} (${duration(now - cur.since)})\nRecovered: ${iso(now)}\n`,
      },
    };
  }
  return { next: cur };
}
