import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { seed } from './seed-data.js';

export type DB = Database.Database;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS flowers (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, colors TEXT NOT NULL, season_months TEXT NOT NULL,
  toxic_to TEXT NOT NULL, strong_scent INTEGER NOT NULL, heavy_pollen INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS arrangements (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL, category TEXT NOT NULL,
  occasions TEXT NOT NULL, tags TEXT NOT NULL, colors TEXT NOT NULL, flower_ids TEXT NOT NULL,
  price_cents INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS delivery_locations (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL, address TEXT NOT NULL,
  open_hour INTEGER NOT NULL, close_hour INTEGER NOT NULL, rules TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS customers (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, phone TEXT NOT NULL UNIQUE, email TEXT,
  pets TEXT NOT NULL DEFAULT '[]', allergies TEXT NOT NULL DEFAULT '[]', preferences TEXT
);
CREATE TABLE IF NOT EXISTS bookings (
  id TEXT PRIMARY KEY, customer_id TEXT NOT NULL REFERENCES customers(id), occasion TEXT NOT NULL,
  status TEXT NOT NULL, order_json TEXT NOT NULL, delivery_date TEXT NOT NULL,
  total_cents INTEGER NOT NULL, due_now_cents INTEGER NOT NULL, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS bookings_by_date ON bookings(occasion, delivery_date, status);
CREATE TABLE IF NOT EXISTS escalations (
  id INTEGER PRIMARY KEY AUTOINCREMENT, customer_id TEXT, booking_id TEXT, occasion TEXT,
  reason TEXT NOT NULL, priority TEXT NOT NULL, created_at TEXT NOT NULL
);
`;

/** Opens (and creates + seeds, if new) the shop database. Use ":memory:" for tests. */
export function openDb(path: string): DB {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(SCHEMA);
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM flowers').get() as { n: number };
  if (n === 0) seed(db);
  return db;
}
