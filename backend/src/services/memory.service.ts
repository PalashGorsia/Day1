/**
 * Long-term memory backed by PostgreSQL.
 *
 * Two kinds of memory exist in this system:
 *  1. SHORT-TERM (per conversation): the LangGraph checkpointer persists the
 *     full agent state (messages, requirements, tool results) per thread_id.
 *  2. LONG-TERM (per user, across conversations): this service — preferences,
 *     saved trips / travel history. It is injected into the agent's system
 *     prompt at the start of each turn, and exposed via the recallTrips tool.
 */
import { query } from '../databases/postgres';
import { NotFoundError } from '../utils/errors';
import type { PlanSnapshot } from '../types/travel';

/* ----------------------------- Preferences ----------------------------- */

export async function getPreferences(userId: string): Promise<Record<string, string>> {
  const rows = await query<{ pref_key: string; pref_value: string }>(
    'SELECT pref_key, pref_value FROM user_preferences WHERE user_id = $1 ORDER BY pref_key',
    [userId],
  );
  return Object.fromEntries(rows.map((r) => [r.pref_key, r.pref_value]));
}

export async function upsertPreferences(userId: string, prefs: Record<string, string>): Promise<void> {
  for (const [key, value] of Object.entries(prefs)) {
    if (!key.trim() || !value.trim()) continue;
    await query(
      `INSERT INTO user_preferences (user_id, pref_key, pref_value) VALUES ($1, $2, $3)
       ON CONFLICT (user_id, pref_key) DO UPDATE SET pref_value = EXCLUDED.pref_value, updated_at = NOW()`,
      [userId, key.trim().toLowerCase().slice(0, 60), value.trim().slice(0, 500)],
    );
  }
}

export async function deletePreference(userId: string, key: string): Promise<void> {
  await query('DELETE FROM user_preferences WHERE user_id = $1 AND pref_key = $2', [userId, key]);
}

/* ----------------------------- Conversations ----------------------------- */

export interface ConversationRow {
  id: string;
  title: string;
  created_at: Date;
  updated_at: Date;
}

export async function createConversation(userId: string, title = 'New trip'): Promise<ConversationRow> {
  const [row] = await query<ConversationRow>(
    'INSERT INTO conversations (user_id, title) VALUES ($1, $2) RETURNING id, title, created_at, updated_at',
    [userId, title.slice(0, 120)],
  );
  return row!;
}

export async function assertConversationOwner(userId: string, conversationId: string): Promise<ConversationRow> {
  const [row] = await query<ConversationRow>(
    'SELECT id, title, created_at, updated_at FROM conversations WHERE id = $1 AND user_id = $2',
    [conversationId, userId],
  );
  if (!row) throw new NotFoundError('Conversation not found');
  return row;
}

export async function touchConversation(conversationId: string, title?: string): Promise<void> {
  await query('UPDATE conversations SET updated_at = NOW(), title = COALESCE($2, title) WHERE id = $1', [
    conversationId,
    title?.slice(0, 120) ?? null,
  ]);
}

export async function listConversations(userId: string, limit = 30): Promise<ConversationRow[]> {
  return query<ConversationRow>(
    'SELECT id, title, created_at, updated_at FROM conversations WHERE user_id = $1 ORDER BY updated_at DESC LIMIT $2',
    [userId, limit],
  );
}

export async function deleteConversation(userId: string, conversationId: string): Promise<void> {
  await query('DELETE FROM conversations WHERE id = $1 AND user_id = $2', [conversationId, userId]);
}

/* ----------------------------- Trips (saved itineraries / history) ----------------------------- */

export interface TripRow {
  id: string;
  conversation_id: string | null;
  title: string;
  origin: string | null;
  destination: string;
  start_date: string | null;
  end_date: string | null;
  travellers: number | null;
  budget_limit: string | null;
  estimated_total: string | null;
  currency: string;
  status: string;
  plan: PlanSnapshot;
  created_at: Date;
}

const TRIP_COLUMNS = `id, conversation_id, title, origin, destination, to_char(start_date,'YYYY-MM-DD') AS start_date,
  to_char(end_date,'YYYY-MM-DD') AS end_date, travellers, budget_limit, estimated_total, currency, status, plan, created_at`;

export async function saveTrip(userId: string, snapshot: PlanSnapshot, title?: string): Promise<TripRow> {
  const r = snapshot.requirements;
  const [row] = await query<TripRow>(
    `INSERT INTO trips (user_id, conversation_id, title, origin, destination, start_date, end_date, travellers,
                        budget_limit, estimated_total, currency, plan)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING ${TRIP_COLUMNS}`,
    [
      userId,
      snapshot.conversationId,
      (title ?? snapshot.itinerary?.title ?? `Trip to ${r.destination}`).slice(0, 200),
      r.origin ?? null,
      r.destination ?? snapshot.itinerary?.destination ?? 'Unknown',
      r.startDate ?? null,
      r.endDate ?? null,
      r.travellers ?? null,
      r.budget ?? null,
      snapshot.budget?.total ?? null,
      snapshot.budget?.currency ?? r.currency ?? 'INR',
      JSON.stringify(snapshot),
    ],
  );
  return row!;
}

export async function listTrips(userId: string, limit = 50): Promise<Omit<TripRow, 'plan'>[]> {
  return query(
    `SELECT ${TRIP_COLUMNS.replace(', plan', '')} FROM trips WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2`,
    [userId, limit],
  );
}

export async function getTrip(userId: string, tripId: string): Promise<TripRow> {
  const [row] = await query<TripRow>(`SELECT ${TRIP_COLUMNS} FROM trips WHERE id = $1 AND user_id = $2`, [tripId, userId]);
  if (!row) throw new NotFoundError('Trip not found');
  return row;
}

export async function updateTripStatus(userId: string, tripId: string, status: 'saved' | 'completed' | 'cancelled'): Promise<void> {
  const rows = await query('UPDATE trips SET status = $3 WHERE id = $1 AND user_id = $2 RETURNING id', [tripId, userId, status]);
  if (!rows.length) throw new NotFoundError('Trip not found');
}

export async function deleteTrip(userId: string, tripId: string): Promise<void> {
  await query('DELETE FROM trips WHERE id = $1 AND user_id = $2', [tripId, userId]);
}

/* ----------------------------- Memory context for the LLM ----------------------------- */

/** Compact, token-cheap text summary injected into the system prompt each turn. */
export async function buildMemoryContext(userId: string): Promise<string> {
  const [prefs, trips] = await Promise.all([getPreferences(userId), listTrips(userId, 5)]);
  const lines: string[] = [];
  if (Object.keys(prefs).length) {
    lines.push('Known user preferences:');
    for (const [k, v] of Object.entries(prefs)) lines.push(`- ${k}: ${v}`);
  }
  if (trips.length) {
    lines.push('Recent saved trips (use recallTrips for details):');
    for (const t of trips) {
      lines.push(
        `- [${t.id}] ${t.title}: ${t.origin ?? '?'} → ${t.destination}, ${t.start_date ?? '?'} to ${t.end_date ?? '?'}, ` +
          `${t.travellers ?? '?'} traveller(s), est. ${t.currency} ${t.estimated_total ?? '?'} (budget ${t.budget_limit ?? '?'}), status ${t.status}`,
      );
    }
  }
  return lines.length ? lines.join('\n') : 'No stored preferences or past trips for this user yet.';
}
