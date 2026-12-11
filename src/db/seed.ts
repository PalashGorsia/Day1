/** `npm run seed` — delete the database file and recreate it with the demo catalog. */
import 'dotenv/config';
import { rmSync } from 'node:fs';
import { openDb } from './client.js';

const path = process.env.FLORIST_DB || './data/florist.db';
if (process.argv.includes('--reset')) {
  for (const suffix of ['', '-wal', '-shm']) rmSync(path + suffix, { force: true });
}
const db = openDb(path);
const count = (t: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n;
console.log(`Seeded ${path}: ${count('flowers')} flowers, ${count('arrangements')} catalog items, ${count('delivery_locations')} locations, ${count('customers')} customers, ${count('bookings')} bookings.`);
db.close();
