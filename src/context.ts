import { z } from 'zod';
import type { DB } from './db/client.js';
import { Repo } from './db/repo.js';
import { OCCASIONS } from './domain/occasions.js';
import type { Customer, Finding } from './domain/types.js';

/** What the Concierge passes to a specialist when it hands off (the handoff's inputType). */
export const OccasionBrief = z.object({
  occasion: z.enum(OCCASIONS),
  eventDate: z.string().nullable().describe('Event / service / delivery date if mentioned, as YYYY-MM-DD'),
  urgency: z.enum(['same_day', 'within_week', 'planned']),
  recipientType: z
    .enum(['funeral_home', 'family_home', 'hospital', 'venue', 'office', 'partner', 'friend_or_family', 'unknown'])
    .describe('Who or where the flowers are going to'),
  knownDetails: z.string().describe('Everything the customer has already said, so the specialist does not ask again'),
});
export type OccasionBrief = z.infer<typeof OccasionBrief>;

/**
 * Local run context. Tools and dynamic instructions read it; it is never sent to the model.
 */
export interface FloristContext {
  repo: Repo;
  /** Injectable clock, so policy decisions are reproducible in tests and demos. */
  now: () => Date;
  customer: Customer | null;
  brief: OccasionBrief | null;
  sessionId: string;
  /** Debug trail of policy findings returned by tools during this session. */
  lastFindings: Finding[];
}

export function makeContext(db: DB, opts: { now?: () => Date; sessionId?: string } = {}): FloristContext {
  return {
    repo: new Repo(db),
    now: opts.now ?? (() => new Date()),
    customer: null,
    brief: null,
    sessionId: opts.sessionId ?? `S-${Date.now().toString(36)}`,
    lastFindings: [],
  };
}

/** FLORIST_NOW pins the clock (local time "YYYY-MM-DDTHH:mm"), otherwise real time. */
export function clockFromEnv(): () => Date {
  const pinned = process.env.FLORIST_NOW?.trim();
  if (!pinned) return () => new Date();
  const d = new Date(pinned);
  if (Number.isNaN(d.getTime())) throw new Error(`FLORIST_NOW="${pinned}" is not a valid local date-time (YYYY-MM-DDTHH:mm).`);
  return () => new Date(d);
}
