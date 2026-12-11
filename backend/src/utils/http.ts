import { UpstreamError } from './errors';

/**
 * Small fetch wrapper used by every external API client:
 *  - enforces a timeout (external APIs must never hang the agent),
 *  - parses JSON,
 *  - converts non-2xx responses into UpstreamError with a trimmed body.
 */
export async function fetchJson<T>(
  provider: string,
  url: string,
  init: RequestInit & { timeoutMs?: number } = {},
): Promise<T> {
  const { timeoutMs = 15_000, ...rest } = init;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(url, { ...rest, signal: controller.signal });
    const text = await res.text();
    if (!res.ok) {
      throw new UpstreamError(provider, `HTTP ${res.status}`, text.slice(0, 500));
    }
    return (text ? JSON.parse(text) : {}) as T;
  } catch (err) {
    if (err instanceof UpstreamError) throw err;
    if ((err as Error).name === 'AbortError') {
      throw new UpstreamError(provider, `request timed out after ${timeoutMs}ms`);
    }
    throw new UpstreamError(provider, (err as Error).message);
  } finally {
    clearTimeout(timer);
  }
}
