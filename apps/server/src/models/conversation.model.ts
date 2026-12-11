import { Schema, model } from 'mongoose';
import type { Intent, Stage } from '@booking/shared';

const messageSchema = new Schema(
  {
    role: { type: String, enum: ['user', 'assistant', 'tool'], required: true },
    content: { type: String, default: '' },
    toolCalls: { type: Schema.Types.Mixed },
    toolCallId: String,
    at: { type: Date, default: Date.now },
  },
  { _id: false },
);

const conversationSchema = new Schema(
  {
    sessionId: { type: String, required: true, unique: true },
    tenantId: { type: String, default: 'default' },
    intent: { type: String, default: 'unknown' },
    stage: { type: String, default: 'GREETING' },
    slots: { type: Schema.Types.Mixed, default: {} },
    /** Key of the availability-relevant slots at the time availability was last confirmed. */
    availabilityKey: { type: String },
    parkedDrafts: { type: [{ intent: String, slots: Schema.Types.Mixed }], default: [] },
    messages: { type: [messageSchema], default: [] },
    summary: { type: String, default: '' },
    bookingRefs: { type: [String], default: [] },
    /** Number of user turns so far (1-based while a turn is running). */
    turn: { type: Number, default: 0 },
    /** Turn in which the confirmation summary was last shown; booking needs a later turn. */
    confirmAskedTurn: { type: Number },
    version: { type: Number, default: 0 },
    expiresAt: { type: Date, default: () => new Date(Date.now() + 7 * 24 * 3600 * 1000) },
  },
  { timestamps: true },
);

conversationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export interface ConversationMessage {
  role: 'user' | 'assistant' | 'tool';
  content: string;
  toolCalls?: unknown;
  toolCallId?: string;
  at?: Date;
}

export interface ConversationState {
  sessionId: string;
  intent: Intent;
  stage: Stage;
  slots: Record<string, unknown>;
  availabilityKey?: string;
  parkedDrafts: { intent: Intent; slots: Record<string, unknown> }[];
  messages: ConversationMessage[];
  summary: string;
  bookingRefs: string[];
  turn: number;
  confirmAskedTurn?: number;
  version: number;
}

export const ConversationModel = model('Conversation', conversationSchema);
