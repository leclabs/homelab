import type { Alert } from './types.ts';

/** RFC 5322 message, plain text in UTF-8 as base64 so any observed error text is safe. */
export function buildMime(args: {
  from: string;
  to: string;
  alert: Alert;
  date: Date;
  messageId: string;
}): string {
  const { from, to, alert, date, messageId } = args;
  const body = btoa(
    String.fromCharCode(...new TextEncoder().encode(alert.text)),
  )
    .match(/.{1,76}/g)
    ?.join('\r\n');
  const header = (value: string) => value.replace(/[\r\n]+/g, ' ');
  return [
    `From: ${header(from)}`,
    `To: ${header(to)}`,
    `Subject: ${header(alert.subject).replace(/[^\x20-\x7e]/g, '?')}`,
    `Date: ${date.toUTCString()}`,
    `Message-ID: <${messageId}>`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    `${body ?? ''}`,
    '',
  ].join('\r\n');
}
