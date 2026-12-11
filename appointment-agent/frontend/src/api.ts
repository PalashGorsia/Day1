import type { Appointment, Business, BusinessType, ChatMessage, ChatResponse, Health, Session, PendingAction, LastBooking } from "./types";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, {
    headers: { "Content-Type": "application/json" },
    ...init,
  });
  if (!res.ok) {
    let detail = res.statusText;
    try {
      detail = (await res.json()).detail ?? detail;
    } catch {
      /* ignore */
    }
    throw new Error(typeof detail === "string" ? detail : JSON.stringify(detail));
  }
  return res.json() as Promise<T>;
}

export const api = {
  health: () => request<Health>("/health"),
  businesses: () => request<Business[]>("/businesses"),
  sessions: () => request<Session[]>("/sessions"),
  createSession: (business_type: BusinessType | null) =>
    request<{ session: Session; messages: ChatMessage[] }>("/sessions", {
      method: "POST",
      body: JSON.stringify({ business_type }),
    }),
  getSession: (id: string) =>
    request<{
      session: Session;
      messages: ChatMessage[];
      state: { business_type: BusinessType | null; pending_action: PendingAction | null; last_booking: LastBooking | null };
    }>(`/sessions/${id}`),
  chat: (session_id: string, message: string, business_type: BusinessType | null, simulate_api_failures = 0) =>
    request<ChatResponse>("/chat", {
      method: "POST",
      body: JSON.stringify({ session_id, message, business_type, simulate_api_failures }),
    }),
  appointments: () => request<Appointment[]>("/appointments?limit=12"),
};
