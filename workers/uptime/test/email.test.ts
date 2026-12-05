import { describe, expect, it } from 'vitest';
import { buildMime } from '../src/email.ts';

const base = {
  from: 'alerts@leclabs.ai',
  to: 'lance.caraccioli@gmail.com',
  date: new Date('2026-12-05T10:00:00Z'),
  messageId: 'abc@leclabs.ai',
};

function parse(raw: string) {
  const [head = '', ...rest] = raw.split('\r\n\r\n');
  const headers = Object.fromEntries(
    head
      .split('\r\n')
      .map((l) => [l.slice(0, l.indexOf(':')), l.slice(l.indexOf(':') + 2)]),
  );
  const body = Buffer.from(
    rest.join('\r\n\r\n').replace(/\r\n/g, ''),
    'base64',
  ).toString('utf8');
  return { headers, body };
}

describe('buildMime', () => {
  it('carries the addresses, subject and body of the alert', () => {
    const { headers, body } = parse(
      buildMime({
        ...base,
        alert: { subject: '[uptime] DOWN: x', text: 'x is down\nHTTP 502\n' },
      }),
    );
    expect(headers.From).toBe('alerts@leclabs.ai');
    expect(headers.To).toBe('lance.caraccioli@gmail.com');
    expect(headers.Subject).toBe('[uptime] DOWN: x');
    expect(headers['Message-ID']).toBe('<abc@leclabs.ai>');
    expect(headers.Date).toBe('Sat, 05 Dec 2026 10:00:00 GMT');
    expect(body).toBe('x is down\nHTTP 502\n');
  });

  it('keeps non-ASCII text and wraps a long body at 76 columns', () => {
    const text = `${'é'.repeat(200)}\n`;
    const raw = buildMime({ ...base, alert: { subject: 's', text } });
    expect(parse(raw).body).toBe(text);
    for (const line of raw.split('\r\n'))
      expect(line.length).toBeLessThanOrEqual(78);
  });

  it('cannot be given an extra header through the subject', () => {
    const raw = buildMime({
      ...base,
      alert: { subject: 'a\r\nBcc: evil@x.y', text: 't' },
    });
    expect(raw).not.toMatch(/^Bcc:/m);
  });
});
