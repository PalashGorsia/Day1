export type BusinessType = "clinic" | "florist";

export interface ToolTrace {
  name: string;
  args: Record<string, unknown>;
  ok: boolean;
  summary: string;
  blocked: boolean;
}

export interface ChatMessage {
  role: "user" | "assistant" | "system";
  content: string;
  meta?: { tool_trace?: ToolTrace[]; business_type?: string | null; welcome?: boolean } | null;
  created_at?: string;
  error?: boolean;
}

export interface PendingAction {
  action: "book" | "reschedule" | "cancel";
  summary: Record<string, any>;
}

export interface LastBooking {
  id: string;
  business_id: string;
  service_name: string;
  provider_name: string;
  customer_name: string;
  appointment_date: string;
  appointment_time: string;
  date_display: string;
  time_display: string;
  status: string;
  timezone: string;
}

export interface ChatResponse {
  session_id: string;
  reply: string;
  business_type: BusinessType | null;
  tool_trace: ToolTrace[];
  pending_action: PendingAction | null;
  last_booking: LastBooking | null;
  llm_provider: string;
}

export interface Session {
  id: string;
  business_type: BusinessType | null;
  title: string;
  status: string;
  last_booking_id: string | null;
  created_at: string;
  updated_at: string;
  message_count?: number;
}

export interface Business {
  id: BusinessType;
  name: string;
  tagline: string;
  opening_hours: string;
  services: { id: string; name: string; category: string; duration_minutes: number }[];
}

export interface Appointment {
  id: string;
  business_id: string;
  service: string;
  provider: string;
  customer: string;
  appointment_date: string;
  appointment_time: string;
  status: string;
  created_at: string;
  updated_at: string;
}

export interface Health {
  status: string;
  llm_provider: string;
  llm_model: string;
  mock_llm: boolean;
}
