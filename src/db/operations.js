// Idempotency ledger helpers shared by backend services.
import crypto from 'node:crypto';

export function findOperation(db, key) {
  if (!key) return null;
  const row = db.prepare('SELECT result FROM operations WHERE idempotency_key = ?').get(key);
  return row ? JSON.parse(row.result) : null;
}

export function recordOperation(db, key, environment, operation, result) {
  if (!key) return;
  db.prepare('INSERT INTO operations (idempotency_key, environment, operation, result) VALUES (?, ?, ?, ?)')
    .run(key, environment, operation, JSON.stringify(result));
}

/** Human-friendly unique reference, e.g. APT-20261212-7KQ2. */
export function makeReference(prefix, date) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(4);
  const suffix = [...bytes].map((b) => alphabet[b % alphabet.length]).join('');
  return `${prefix}-${date.replaceAll('-', '')}-${suffix}`;
}
