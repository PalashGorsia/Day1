import { openDatabase } from '../src/db/database.js';
import { createClock } from '../src/core/clock.js';
import { ConversationStore } from '../src/core/memory.js';
import { Agent } from '../src/core/agent.js';
import { ScriptedLLM } from '../src/core/llm/scripted.js';
import { loadEnvironments, prepareEnvironments } from '../src/environments/index.js';

// Friday 2026-12-11, 10:00 UTC. "Tomorrow" is Saturday 2026-12-12, the next Sunday is 2026-12-13.
export const NOW = '2026-12-11T10:00:00Z';
export const TODAY = '2026-12-11';
export const TOMORROW = '2026-12-12';
export const SUNDAY = '2026-12-13';

export const silentLogger = { error() {}, warn() {}, log() {} };

export async function createTestSystem({ steps = [], now = NOW } = {}) {
  const db = openDatabase(':memory:');
  const clock = createClock({ timeZone: 'UTC', now });
  const environments = await loadEnvironments();
  prepareEnvironments(environments, db, clock);
  const llm = new ScriptedLLM(steps);
  const store = new ConversationStore(db);
  const agent = new Agent({ llm, store, environments, db, clock, logger: silentLogger });
  return { db, clock, environments, llm, store, agent };
}

/** Find the tool result for a tool name inside an agent turn's trace. */
export const traceOf = (res, name) => res.trace.filter((t) => t.name === name);
