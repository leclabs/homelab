import { describe, expect, it } from 'vitest';
import {
  type CheckState,
  evaluateCheck,
  evaluateJob,
  type JobState,
} from '../src/state.ts';

const target = { name: 'leclabs.ai', url: 'https://leclabs.ai/' };
const fail = { ok: false, detail: 'HTTP 502' };
const pass = { ok: true, detail: 'HTTP 200' };
const T0 = Date.parse('2026-12-05T10:00:00Z');
const MIN = 60_000;

describe('evaluateCheck', () => {
  it('starts a check never seen as up, with no alert', () => {
    const { next, alert } = evaluateCheck(undefined, pass, T0, target, 2);
    expect(next).toEqual({ status: 'up', failures: 0, since: T0 });
    expect(alert).toBeUndefined();
  });

  it('stays up after one failure, with no alert', () => {
    const { next, alert } = evaluateCheck(undefined, fail, T0, target, 2);
    expect(next).toMatchObject({ status: 'up', failures: 1 });
    expect(alert).toBeUndefined();
  });

  it('goes down on the second consecutive failure, alerting once with the observed status', () => {
    const one: CheckState = { status: 'up', failures: 1, since: T0 };
    const { next, alert } = evaluateCheck(one, fail, T0 + 5 * MIN, target, 2);
    expect(next).toEqual({ status: 'down', failures: 2, since: T0 + 5 * MIN });
    expect(alert?.subject).toBe('[uptime] DOWN: leclabs.ai');
    expect(alert?.text).toContain('leclabs.ai');
    expect(alert?.text).toContain('HTTP 502');
  });

  it('forgets a lone failure when a success follows', () => {
    const one: CheckState = { status: 'up', failures: 1, since: T0 };
    const { next, alert } = evaluateCheck(one, pass, T0 + 5 * MIN, target, 2);
    expect(next).toEqual({ status: 'up', failures: 0, since: T0 });
    expect(alert).toBeUndefined();
  });

  it('sends no email while a check stays down', () => {
    const down: CheckState = { status: 'down', failures: 2, since: T0 };
    const { next, alert } = evaluateCheck(down, fail, T0 + 10 * MIN, target, 2);
    expect(next).toEqual(down);
    expect(alert).toBeUndefined();
  });

  it('recovers on one success, alerting once with the downtime', () => {
    const down: CheckState = { status: 'down', failures: 4, since: T0 };
    const { next, alert } = evaluateCheck(down, pass, T0 + 25 * MIN, target, 2);
    expect(next).toEqual({ status: 'up', failures: 0, since: T0 + 25 * MIN });
    expect(alert?.subject).toBe('[uptime] RECOVERED: leclabs.ai');
    expect(alert?.text).toContain('HTTP 200');
    expect(alert?.text).toContain('25 min');
  });

  it('sends no email while a check stays up', () => {
    const up: CheckState = { status: 'up', failures: 0, since: T0 };
    const { next, alert } = evaluateCheck(up, pass, T0 + 5 * MIN, target, 2);
    expect(next).toEqual(up);
    expect(alert).toBeUndefined();
  });
});

describe('evaluateJob', () => {
  const job = { name: 'backup', maxAgeMs: 26 * 60 * MIN };
  const up: JobState = { status: 'up', since: T0, firstSeen: T0 };

  it('is up within 26 h of the last heartbeat, with no alert', () => {
    const { next, alert } = evaluateJob(up, T0, T0 + 26 * 60 * MIN, job);
    expect(next.status).toBe('up');
    expect(alert).toBeUndefined();
  });

  it('is overdue past 26 h, alerting once with the last heartbeat', () => {
    const now = T0 + 26 * 60 * MIN + 1;
    const { next, alert } = evaluateJob(up, T0, now, job);
    expect(next).toEqual({ status: 'down', since: now, firstSeen: T0 });
    expect(alert?.subject).toBe('[uptime] DOWN: job backup');
    expect(alert?.text).toContain('26 h');
    expect(alert?.text).toContain(new Date(T0).toISOString());
  });

  it('counts a job that never pinged from its first sighting', () => {
    const first = evaluateJob(undefined, undefined, T0, job);
    expect(first.next).toEqual({ status: 'up', since: T0, firstSeen: T0 });
    expect(first.alert).toBeUndefined();
    const later = evaluateJob(first.next, undefined, T0 + 27 * 60 * MIN, job);
    expect(later.next.status).toBe('down');
    expect(later.alert?.text).toContain('no heartbeat');
  });

  it('sends no email while a job stays overdue', () => {
    const down: JobState = { status: 'down', since: T0, firstSeen: T0 };
    const { next, alert } = evaluateJob(down, T0, T0 + 40 * 60 * MIN, job);
    expect(next).toEqual(down);
    expect(alert).toBeUndefined();
  });

  it('recovers at the next heartbeat, alerting once', () => {
    const down: JobState = { status: 'down', since: T0, firstSeen: T0 };
    const ping = T0 + 40 * 60 * MIN;
    const { next, alert } = evaluateJob(down, ping, ping + MIN, job);
    expect(next.status).toBe('up');
    expect(alert?.subject).toBe('[uptime] RECOVERED: job backup');
  });
});
