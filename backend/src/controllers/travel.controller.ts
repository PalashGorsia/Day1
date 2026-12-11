/**
 * Travel controller: thin HTTP layer. Validates input, enforces ownership,
 * delegates to the agent runtime and memory service.
 */
import type { Request, Response } from 'express';
import { z } from 'zod';
import { currentUserId } from '../middleware/auth';
import * as memory from '../services/memory.service';
import { getHistory, getSnapshot, runTurn, type AgentEvent } from '../agents/travelAgent';
import { env } from '../config/env';
import { logger } from '../utils/logger';
import { ValidationError } from '../utils/errors';
import type { PlanSnapshot } from '../types/travel';

export const MessageSchema = z.object({
  message: z.string().trim().min(1, 'Message cannot be empty').max(4000),
});

export const SaveTripSchema = z.object({
  conversationId: z.string().uuid(),
  title: z.string().trim().min(1).max(200).optional(),
});

export const TripStatusSchema = z.object({ status: z.enum(['saved', 'completed', 'cancelled']) });

export const PreferencesSchema = z.record(z.string().trim().min(1).max(60), z.string().trim().min(1).max(500));

const uuidParam = (req: Request, name: string): string => {
  const value = req.params[name];
  if (typeof value !== 'string' || !z.string().uuid().safeParse(value).success) throw new ValidationError(`Invalid ${name}`);
  return value;
};

function titleFor(s: PlanSnapshot): string | undefined {
  const r = s.requirements;
  if (!r.destination) return undefined;
  return `${r.origin ? `${r.origin} → ` : ''}${r.destination}${r.durationDays ? ` (${r.durationDays} days)` : ''}`;
}

/* ----------------------------- Conversations ----------------------------- */

export async function createConversation(req: Request, res: Response) {
  res.status(201).json({ conversation: await memory.createConversation(currentUserId(req)) });
}

export async function listConversations(req: Request, res: Response) {
  res.json({ conversations: await memory.listConversations(currentUserId(req)) });
}

export async function getConversation(req: Request, res: Response) {
  const userId = currentUserId(req);
  const id = uuidParam(req, 'id');
  const conversation = await memory.assertConversationOwner(userId, id);
  const [messages, snapshot] = await Promise.all([getHistory(id, userId), getSnapshot(id, userId)]);
  res.json({ conversation, messages, snapshot });
}

export async function deleteConversation(req: Request, res: Response) {
  await memory.deleteConversation(currentUserId(req), uuidParam(req, 'id'));
  res.status(204).end();
}

/**
 * POST /conversations/:id/messages
 * Streams agent trace events as Server-Sent Events when the client sends
 * `Accept: text/event-stream`; otherwise returns the final snapshot as JSON.
 */
export async function sendMessage(req: Request, res: Response) {
  const userId = currentUserId(req);
  const conversationId = uuidParam(req, 'id');
  await memory.assertConversationOwner(userId, conversationId);
  const { message } = req.body as z.infer<typeof MessageSchema>;
  const wantsStream = (req.headers.accept ?? '').includes('text/event-stream');

  if (!wantsStream) {
    const snapshot = await runTurn({ userId, conversationId, message }, () => undefined);
    await memory.touchConversation(conversationId, titleFor(snapshot));
    res.json({ snapshot });
    return;
  }

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  const send = (e: AgentEvent) => {
    if (!res.writableEnded) res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
  };
  const heartbeat = setInterval(() => !res.writableEnded && res.write(': ping\n\n'), 15_000);

  try {
    const snapshot = await runTurn({ userId, conversationId, message }, send);
    await memory.touchConversation(conversationId, titleFor(snapshot));
  } catch (err) {
    logger.error({ err, conversationId }, 'Agent run failed');
    // Don't leak upstream/internal error details to clients in production.
    const detail = env.NODE_ENV === 'production' ? 'The agent could not complete this request. Please try again.' : (err as Error).message;
    send({ type: 'error', message: detail || 'Agent failed' });
  } finally {
    clearInterval(heartbeat);
    res.end();
  }
}

/** POST /plan — one-shot convenience endpoint: new conversation + first message (JSON). */
export async function planTrip(req: Request, res: Response) {
  const userId = currentUserId(req);
  const { message } = req.body as z.infer<typeof MessageSchema>;
  const conversation = await memory.createConversation(userId);
  const snapshot = await runTurn({ userId, conversationId: conversation.id, message }, () => undefined);
  await memory.touchConversation(conversation.id, titleFor(snapshot));
  res.status(201).json({ conversationId: conversation.id, snapshot });
}

/* ----------------------------- Trips (saved itineraries) ----------------------------- */

export async function saveTrip(req: Request, res: Response) {
  const userId = currentUserId(req);
  const { conversationId, title } = req.body as z.infer<typeof SaveTripSchema>;
  await memory.assertConversationOwner(userId, conversationId);
  const snapshot = await getSnapshot(conversationId, userId);
  if (!snapshot.itinerary) throw new ValidationError('There is no completed itinerary to save in this conversation yet');
  res.status(201).json({ trip: await memory.saveTrip(userId, snapshot, title) });
}

export async function listTrips(req: Request, res: Response) {
  res.json({ trips: await memory.listTrips(currentUserId(req)) });
}

export async function getTrip(req: Request, res: Response) {
  res.json({ trip: await memory.getTrip(currentUserId(req), uuidParam(req, 'id')) });
}

export async function updateTripStatus(req: Request, res: Response) {
  const { status } = req.body as z.infer<typeof TripStatusSchema>;
  await memory.updateTripStatus(currentUserId(req), uuidParam(req, 'id'), status);
  res.status(204).end();
}

export async function deleteTrip(req: Request, res: Response) {
  await memory.deleteTrip(currentUserId(req), uuidParam(req, 'id'));
  res.status(204).end();
}

/* ----------------------------- Preferences ----------------------------- */

export async function getPreferences(req: Request, res: Response) {
  res.json({ preferences: await memory.getPreferences(currentUserId(req)) });
}

export async function updatePreferences(req: Request, res: Response) {
  const userId = currentUserId(req);
  await memory.upsertPreferences(userId, req.body as Record<string, string>);
  res.json({ preferences: await memory.getPreferences(userId) });
}

export async function deletePreference(req: Request, res: Response) {
  const key = req.params.key;
  if (typeof key !== 'string') throw new ValidationError('Invalid key');
  await memory.deletePreference(currentUserId(req), key);
  res.status(204).end();
}
