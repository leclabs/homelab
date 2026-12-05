// What the Worker watches. To add a check or a job, add a line here.

/** A public name: up when it answers 2xx or 3xx (redirects are not followed). */
export interface Check {
  name: string;
  url: string;
  /** Highest status counted as up, exclusive: 400 for 2xx-3xx, 300 for 2xx. */
  below: number;
}

/** A timer job that checks in with `POST /ping/<name>` on success. */
export interface Job {
  name: string;
  /** Longest silence before the job counts as not running. */
  maxAgeMs: number;
}

const HOUR = 3_600_000;

export const CHECKS: readonly Check[] = [
  { name: 'leclabs.ai', url: 'https://leclabs.ai/', below: 400 },
  { name: 'caraccioli.me', url: 'https://caraccioli.me/', below: 400 },
  { name: 'bozwell.ai', url: 'https://bozwell.ai/', below: 400 },
  {
    name: 'oidc.leclabs.ai',
    url: 'https://oidc.leclabs.ai/-/health/ready/',
    below: 300,
  },
];

export const JOBS: readonly Job[] = [
  { name: 'backup', maxAgeMs: 26 * HOUR },
  { name: 'renovate', maxAgeMs: 26 * HOUR },
];

/** Consecutive failed probes before a check is down, to ride out a blip. */
export const FAILURES_TO_DOWN = 2;

/** Each probe gives up after this long and counts as a failure. */
export const PROBE_TIMEOUT_MS = 10_000;

/** A heartbeat's timestamp may differ from the Worker's clock by this much. */
export const PING_WINDOW_S = 300;
