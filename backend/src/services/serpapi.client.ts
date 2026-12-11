/**
 * SerpApi client — used for the Google Flights and Google Hotels engines.
 * Returns real prices scraped live from Google; requires SERPAPI_API_KEY.
 */
import { env } from '../config/env';
import { fetchJson } from '../utils/http';

export function isSerpApiConfigured(): boolean {
  return Boolean(env.SERPAPI_API_KEY);
}

export async function serpApiSearch<T>(params: Record<string, string | number | undefined>): Promise<T> {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined) qs.set(k, String(v));
  qs.set('api_key', env.SERPAPI_API_KEY ?? '');
  return fetchJson<T>('SerpApi', `https://serpapi.com/search.json?${qs.toString()}`, { timeoutMs: 30_000 });
}
