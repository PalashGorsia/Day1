// Reset and re-seed demo data:  npm run seed
import { openDatabase } from '../src/db/database.js';
import { createClock } from '../src/core/clock.js';
import { loadEnvironments, prepareEnvironments } from '../src/environments/index.js';

const db = openDatabase();
const clock = createClock();
const envs = await loadEnvironments();
db.exec('DELETE FROM messages; DELETE FROM sessions; DELETE FROM operations;');
prepareEnvironments(envs, db, clock, { reset: true });

const count = (t) => db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;
console.log(`Seeded ${process.env.DATABASE_PATH || 'data/app.db'} (today = ${clock.today()}, ${clock.timeZone})`);
console.log(`  clinic:  ${count('clinic_doctors')} doctors, ${count("clinic_slots WHERE status = 'available'")} free slots`);
console.log(`  florist: ${count('florist_flowers')} flowers, ${db.prepare('SELECT SUM(stock) AS n FROM florist_flowers').get().n} stems/pots in stock`);
