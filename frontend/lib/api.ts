/**
 * Typed API client for the Express backend.
 * The JWT is kept in localStorage and sent as a Bearer token.
 */
import type { AgentEvent, ChatMessage, Conversation, PlanSnapshot, Trip, TripSummary, User } from './types';

export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';
const TOKEN_KEY = 'travel_planner_token';

export const tokenStore = {
  get: () => (typeof window === 'undefined' ? null : localStorage.getItem(TOKEN_KEY)),
  set: (t: string) => localStorage.setItem(TOKEN_KEY, t),
  clear: () => localStorage.removeItem(TOKEN_KEY),
};

export class ApiError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = tokenStore.get();
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      ...init,
      signal: init.signal ?? AbortSignal.timeout(15_000),
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...init.headers,
      },
    });
  } catch {
    throw new ApiError(
      `Cannot reach the API at ${API_URL}. Is the backend running, and is its CORS_ORIGIN set to this site's address?`,
      0,
    );
  }
  if (res.status === 204) return undefined as T;
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401) tokenStore.clear();
    throw new ApiError(body?.error?.message ?? `Request failed (${res.status})`, res.status);
  }
  return body as T;
}

export const api = {
  register: (email: string, name: string, password: string) =>
    request<{ user: User; token: string }>('/api/auth/register', { method: 'POST', body: JSON.stringify({ email, name, password }) }),
  login: (email: string, password: string) =>
    request<{ user: User; token: string }>('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) }),
  me: () => request<{ user: User }>('/api/auth/me'),

  health: () =>
    request<{ model: string; providers: Record<string, { provider: string; configured: boolean }> }>('/api/health'),

  createConversation: () => request<{ conversation: Conversation }>('/api/travel/conversations', { method: 'POST' }),
  listConversations: () => request<{ conversations: Conversation[] }>('/api/travel/conversations'),
  getConversation: (id: string) =>
    request<{ conversation: Conversation; messages: ChatMessage[]; snapshot: PlanSnapshot }>(`/api/travel/conversations/${id}`),
  deleteConversation: (id: string) => request<void>(`/api/travel/conversations/${id}`, { method: 'DELETE' }),

  saveTrip: (conversationId: string, title?: string) =>
    request<{ trip: TripSummary }>('/api/travel/trips', { method: 'POST', body: JSON.stringify({ conversationId, title }) }),
  listTrips: () => request<{ trips: TripSummary[] }>('/api/travel/trips'),
  getTrip: (id: string) => request<{ trip: Trip }>(`/api/travel/trips/${id}`),
  updateTripStatus: (id: string, status: 'saved' | 'completed' | 'cancelled') =>
    request<void>(`/api/travel/trips/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) }),
  deleteTrip: (id: string) => request<void>(`/api/travel/trips/${id}`, { method: 'DELETE' }),

  getPreferences: () => request<{ preferences: Record<string, string> }>('/api/travel/preferences'),
  deletePreference: (key: string) => request<void>(`/api/travel/preferences/${encodeURIComponent(key)}`, { method: 'DELETE' }),
};

/**
 * Send a chat message and consume the Server-Sent Events stream of agent
 * trace events (fetch + ReadableStream, because EventSource cannot POST).
 */
export async function streamMessage(
  conversationId: string,
  message: string,
  onEvent: (e: AgentEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const token = tokenStore.get();
  const res = await fetch(`${API_URL}/api/travel/conversations/${conversationId}/messages`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ message }),
    signal,
  });
  if (!res.ok || !res.body) {
    const body = await res.json().catch(() => ({}));
    throw new ApiError(body?.error?.message ?? `Request failed (${res.status})`, res.status);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let sep: number;
    while ((sep = buffer.indexOf('\n\n')) >= 0) {
      const raw = buffer.slice(0, sep);
      buffer = buffer.slice(sep + 2);
      const data = raw
        .split('\n')
        .filter((l) => l.startsWith('data: '))
        .map((l) => l.slice(6))
        .join('\n');
      if (data) onEvent(JSON.parse(data) as AgentEvent);
    }
  }
}

export function formatMoney(amount: number | null | undefined, currency = 'INR'): string {
  if (amount === null || amount === undefined) return '—';
  try {
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency, maximumFractionDigits: 0 }).format(amount);
  } catch {
    return `${currency} ${Math.round(amount)}`;
  }
}
