import { z } from 'zod';

export const IntentSchema = z.enum(['unknown', 'clinic', 'florist']);
export type Intent = z.infer<typeof IntentSchema>;

export const StageSchema = z.enum([
  'GREETING',
  'INTENT_DETECTED',
  'COLLECTING',
  'CHECKING_AVAILABILITY',
  'AWAITING_CONFIRMATION',
  'BOOKED',
  'CANCELLED',
  'HANDOFF',
]);
export type Stage = z.infer<typeof StageSchema>;

export const ChatRequestSchema = z.object({
  sessionId: z.string().min(8).max(64).optional(),
  message: z.string().trim().min(1).max(2000),
});
export type ChatRequest = z.infer<typeof ChatRequestSchema>;

export interface ChatResponse {
  sessionId: string;
  reply: string;
  intent: Intent;
  stage: Stage;
  slots: Record<string, unknown>;
  missingFields: string[];
  toolTrace: { tool: string; ok: boolean; ms: number }[];
  bookingRef?: string;
}
