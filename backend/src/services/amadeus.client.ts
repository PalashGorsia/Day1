/**
 * Amadeus API client (OAuth2 client-credentials, token cached until expiry).
 *
 * NOTE: Amadeus retired its *Self-Service* developer portal on 17 July 2026.
 * This client works with Amadeus Enterprise credentials — point
 * AMADEUS_BASE_URL at the host your contract gives you. Without credentials
 * the provider reports itself as unavailable (no fake data).
 */
import { env } from '../config/env';
import { fetchJson } from '../utils/http';

let token: { value: string; expiresAt: number } | null = null;

export function isAmadeusConfigured(): boolean {
  return Boolean(env.AMADEUS_CLIENT_ID && env.AMADEUS_CLIENT_SECRET);
}

async function getAccessToken(): Promise<string> {
  if (token && Date.now() < token.expiresAt - 60_000) return token.value;

  const body = new URLSearchParams({
    grant_type: 'client_credentials',
    client_id: env.AMADEUS_CLIENT_ID ?? '',
    client_secret: env.AMADEUS_CLIENT_SECRET ?? '',
  });
  const res = await fetchJson<{ access_token: string; expires_in: number }>(
    'Amadeus',
    `${env.AMADEUS_BASE_URL}/v1/security/oauth2/token`,
    { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body },
  );
  token = { value: res.access_token, expiresAt: Date.now() + res.expires_in * 1000 };
  return token.value;
}

export async function amadeusGet<T>(path: string, params: Record<string, string | number | undefined>): Promise<T> {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined) qs.set(k, String(v));
  const accessToken = await getAccessToken();
  return fetchJson<T>('Amadeus', `${env.AMADEUS_BASE_URL}${path}?${qs.toString()}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    timeoutMs: 25_000,
  });
}
