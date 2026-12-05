import type { Check } from './config.ts';
import type { Outcome } from './state.ts';

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/** One request, redirects not followed: a 3xx is the answer, not a hop. */
export async function probe(
  check: Check,
  fetcher: Fetch,
  timeoutMs: number,
): Promise<Outcome> {
  try {
    const res = await fetcher(check.url, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
      headers: { 'user-agent': 'leclabs-uptime/1' },
    });
    // Free the connection; the body is not read.
    await res.body?.cancel();
    const ok = res.status >= 200 && res.status < check.below;
    return { ok, detail: `HTTP ${res.status}` };
  } catch (error) {
    const e = error as { name?: string; message?: string };
    if (e.name === 'TimeoutError' || e.name === 'AbortError') {
      return { ok: false, detail: `no answer within ${timeoutMs / 1000} s` };
    }
    return { ok: false, detail: `error: ${e.message ?? String(error)}` };
  }
}
