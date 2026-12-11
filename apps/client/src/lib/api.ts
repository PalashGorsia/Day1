import type { ChatResponse } from '@booking/shared';

export interface BookingRow {
  ref: string;
  type: 'clinic' | 'florist';
  status: string;
  customerName: string;
  createdAt: string;
  details: Record<string, unknown>;
}

async function json<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body?.error?.message ?? `Request failed (${res.status})`);
  return body as T;
}

export const sendMessage = (message: string, sessionId?: string) =>
  fetch('/api/v1/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message, sessionId }),
  }).then((r) => json<ChatResponse>(r));

export const fetchBookings = (sessionId: string) =>
  fetch(`/api/v1/bookings?sessionId=${encodeURIComponent(sessionId)}`).then((r) => json<BookingRow[]>(r));

export const fetchSession = (sessionId: string) =>
  fetch(`/api/v1/sessions/${encodeURIComponent(sessionId)}`).then((r) =>
    json<{ messages: { role: 'user' | 'assistant'; content: string }[] }>(r),
  );
