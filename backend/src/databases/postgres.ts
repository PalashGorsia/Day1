/**
 * PostgreSQL connection pool (node-postgres).
 *
 * One pool is shared by the whole app: our own tables (users, preferences,
 * trips, conversations) AND the LangGraph checkpointer that persists agent
 * state per conversation thread.
 */
import { Pool, type QueryResultRow } from 'pg';
import { env } from '../config/env';
import { logger } from '../utils/logger';

export const pool = new Pool({
  connectionString: env.DATABASE_URL,
  max: 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
});

pool.on('error', (err) => logger.error({ err }, 'Unexpected PostgreSQL pool error'));

/** Typed query helper. Always use parameterised queries ($1, $2...) to avoid SQL injection. */
export async function query<T extends QueryResultRow>(text: string, params: unknown[] = []): Promise<T[]> {
  const result = await pool.query<T>(text, params);
  return result.rows;
}

export async function verifyConnection(): Promise<void> {
  const [row] = await query<{ now: Date }>('SELECT NOW() AS now');
  logger.info({ dbTime: row?.now }, 'PostgreSQL connected');
}

export async function closePool(): Promise<void> {
  await pool.end();
}
