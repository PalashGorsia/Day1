// Persistence layer: a single SQLite database (Node's built-in node:sqlite, no native build step).
// Core tables (sessions, messages, operations) live here; each business environment
// owns and migrates its own tables via its `setupSchema(db)` hook.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

export function openDatabase(file = process.env.DATABASE_PATH || 'data/app.db') {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  migrateCore(db);
  return db;
}

function migrateCore(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS sessions (
      id           TEXT PRIMARY KEY,
      environment  TEXT NOT NULL,
      state        TEXT NOT NULL DEFAULT '{}',
      created_at   TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at   TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS messages (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id  TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
      role        TEXT NOT NULL CHECK (role IN ('user','assistant')),
      content     TEXT NOT NULL,
      created_at  TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_messages_session ON messages(session_id, id);
    -- Idempotency ledger for state-changing operations: one row per logical operation.
    CREATE TABLE IF NOT EXISTS operations (
      idempotency_key TEXT PRIMARY KEY,
      environment     TEXT NOT NULL,
      operation       TEXT NOT NULL,
      result          TEXT NOT NULL,
      created_at      TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
}

/** Run fn inside a write transaction (BEGIN IMMEDIATE serialises concurrent writers). */
export function transaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
