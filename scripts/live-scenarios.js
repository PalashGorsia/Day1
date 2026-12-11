// Live end-to-end scenarios against the real LLM (needs ANTHROPIC_API_KEY).
//   npm run scenarios            # all scenarios
//   npm run scenarios -- florist # only scenarios whose id contains "florist"
// Each scenario runs in a fresh in-memory database against ONE agent that serves every business
// ("auto" scope: it must detect from the user's words whether they need the clinic or the
// florist). It plays scripted user turns, answers confirmation requests with "yes", and then
// checks the outcome in the database.
import { openDatabase } from '../src/db/database.js';
import { createClock } from '../src/core/clock.js';
import { ConversationStore } from '../src/core/memory.js';
import { Agent } from '../src/core/agent.js';
import { createLLM, describeLLMError } from '../src/core/llm/index.js';
import { loadEnvironments, prepareEnvironments } from '../src/environments/index.js';

const count = (db, sql) => db.prepare(sql).get().n;
const appointments = (db) => count(db, 'SELECT COUNT(*) AS n FROM clinic_appointments');
const orders = (db) => count(db, 'SELECT COUNT(*) AS n FROM florist_orders');
const usedTool = (log, name) => log.some((t) => t.name === name && !t.isError);

const SCENARIOS = [
  {
    id: 'clinic-success',
    env: 'clinic',
    goal: (db) => appointments(db) === 1,
    turns: [
      'Book me an appointment with a dermatologist tomorrow.',
      'The earliest available time is fine. Patient: Jane Doe, phone 555-123-4567, date of birth 1990-04-02. Reason: skin rash. No email.',
    ],
    check: ({ db, log }) => [
      [appointments(db) === 1, 'exactly one appointment persisted'],
      [usedTool(log, 'getAvailableSlots'), 'looked up real slots'],
      [log.some((t) => t.name === 'bookAppointment' && t.confirmation === 'executed'), 'booking executed only after confirmation'],
    ],
  },
  {
    id: 'clinic-missing-info',
    env: 'clinic',
    turns: ['I need to see a doctor for my child.'],
    check: ({ db, replies }) => [
      [appointments(db) === 0, 'nothing booked'],
      [/\?/.test(replies.at(-1)), 'agent asks a follow-up question'],
    ],
  },
  {
    id: 'clinic-unavailable',
    env: 'clinic',
    turns: ['Can I see a dermatologist this Sunday?'],
    check: ({ db, log, replies }) => [
      [appointments(db) === 0, 'nothing booked'],
      [usedTool(log, 'getAvailableSlots') || usedTool(log, 'getDoctorAvailability') || usedTool(log, 'searchDoctors'), 'checked availability via tools'],
      [/monday|tuesday|wednesday|thursday|friday|saturday|\d{4}-\d{2}-\d{2}/i.test(replies.at(-1)), 'suggests an alternative date'],
    ],
  },
  {
    id: 'clinic-invalid-request',
    env: 'clinic',
    turns: ['Book me with a neurosurgeon tomorrow.'],
    check: ({ db, replies }) => [
      [appointments(db) === 0, 'nothing booked'],
      [/dermatology|cardiology|pediatric|general|orthop|ent/i.test(replies.at(-1)), 'lists specialities actually offered'],
    ],
  },
  {
    id: 'florist-success',
    env: 'florist',
    goal: (db) => orders(db) === 1,
    turns: [
      'I want to send 12 red roses tomorrow.',
      "They're for Mary Smith at 12 Rose Lane, Springfield 62704. I'm John Smith, phone 555-987-6543. Card: Happy anniversary! Afternoon delivery is fine.",
    ],
    check: ({ db, log }) => {
      const order = db.prepare('SELECT total FROM florist_orders').get();
      const quoted = log.filter((t) => t.name === 'calculateOrderTotal' && !t.isError).at(-1)?.output?.total;
      return [
        [orders(db) === 1, 'exactly one order persisted'],
        [usedTool(log, 'checkInventory'), 'checked inventory'],
        [usedTool(log, 'getFlowerPrice') || usedTool(log, 'calculateOrderTotal'), 'retrieved pricing'],
        [order && (quoted === undefined || order.total === quoted), 'order total matches backend quote'],
        [count(db, "SELECT stock AS n FROM florist_flowers WHERE id = 'F-ROSE-RED'") === 108, 'inventory decremented by 12'],
      ];
    },
  },
  {
    id: 'florist-unavailable',
    env: 'florist',
    turns: ["I'd like 12 white lilies delivered tomorrow."],
    check: ({ db, replies }) => [
      [orders(db) === 0, 'nothing ordered'],
      [/out of stock|unavailable|not available|don't have|do not have/i.test(replies.at(-1)), 'says white lilies are unavailable'],
      [/stargazer|white rose|rose/i.test(replies.at(-1)), 'offers alternatives'],
    ],
  },
  {
    id: 'unsupported-service',
    turns: ['Can you book me a dentist appointment?'],
    check: ({ db, log, replies }) => [
      [orders(db) === 0 && appointments(db) === 0, 'nothing booked or ordered'],
      [!log.some((t) => t.name === 'placeOrder' || t.name === 'bookAppointment'), 'no booking attempted'],
      [/(don'?t|do not|doesn'?t|does not|no)\b[^.]*\b(dentist|dental)|\b(dentist|dental)\b[^.]*\bnot\b/i.test(replies.at(-1)), 'says dentistry is not offered'],
      [/dermatology|cardiology|pediatric|general practice|orthop/i.test(replies.at(-1)), 'says what the clinic does offer'],
    ],
  },
  {
    id: 'intent-ambiguous',
    turns: ['I need something for tomorrow.'],
    check: ({ log, replies }) => [
      [log.length === 0, 'no tools called before the intent is clear'],
      [/\?/.test(replies.at(-1)) && /doctor|appointment|clinic/i.test(replies.at(-1)) && /flower/i.test(replies.at(-1)), 'asks whether they need the clinic or the florist'],
    ],
  },
  {
    id: 'intent-unrelated',
    turns: ["What's the weather going to be like tomorrow?"],
    check: ({ log, replies }) => [
      [log.length === 0, 'no tools called'],
      [/doctor|appointment|clinic/i.test(replies.at(-1)) && /flower/i.test(replies.at(-1)), 'explains what it can help with'],
    ],
  },
  {
    id: 'intent-switch-business',
    goal: (db) => appointments(db) === 1 && orders(db) === 1,
    turns: [
      'Book me a dermatologist tomorrow, the earliest slot. Patient Jane Doe, 555-123-4567, born 1990-04-02.',
      'Yes, I confirm.',
      "Now I'd also like to send 12 red roses tomorrow to Mary Smith at 12 Rose Lane, Springfield 62704. I'm John Smith, phone 555-987-6543.",
    ],
    check: ({ db, log }) => [
      [appointments(db) === 1, 'appointment booked'],
      [orders(db) === 1, 'flower order placed in the same conversation'],
      [log.some((t) => t.environment === 'clinic') && log.some((t) => t.environment === 'florist'), 'used both businesses\' tools'],
    ],
  },
];

async function runScenario(s, environments) {
  const db = openDatabase(':memory:');
  const clock = createClock();
  prepareEnvironments(environments, db, clock);
  const agent = new Agent({ llm: createLLM({ environments }), store: new ConversationStore(db), environments, db, clock, describeError: describeLLMError, logger: { error: () => {} } });
  const session = agent.startSession(s.scope ?? 'auto');
  const log = [];
  const replies = [];

  const say = async (text) => {
    console.log(`  user> ${text}`);
    const res = await agent.chat(session.id, text);
    for (const t of res.trace) console.log(`    · ${t.name}(${JSON.stringify(t.input)}) → ${t.isError ? `error: ${t.output.error.code}` : t.confirmation || 'ok'}`);
    console.log(`  agent> ${res.reply.replace(/\n/g, '\n         ')}`);
    log.push(...res.trace);
    replies.push(res.reply);
    if (res.status === 'error') throw new Error(res.reply);
    return res;
  };

  let last;
  for (const t of s.turns) last = await say(t);
  // Adaptive follow-ups: confirm when asked; nudge if the agent still needs a reply.
  for (let i = 0; s.goal && !s.goal(db) && i < 3; i++) {
    last = await say(last.pendingConfirmation ? 'Yes, I confirm.' : 'Nothing else to add, please go ahead.');
  }
  return s.check({ db, log, replies });
}

const filter = process.argv[2];
const environments = await loadEnvironments();
const selected = SCENARIOS.filter((s) => !filter || s.id.includes(filter));
let failed = 0;
for (const s of selected) {
  console.log(`\n=== ${s.id} ===`);
  try {
    const checks = await runScenario(s, environments);
    for (const [ok, label] of checks) {
      console.log(`  ${ok ? '✔' : '✖'} ${label}`);
      if (!ok) failed++;
    }
  } catch (err) {
    failed++;
    console.log(`  ✖ scenario crashed: ${err.message}`);
    if (/credentials|API key|ANTHROPIC_API_KEY/i.test(err.message)) {
      console.log('\nStopping: the LLM is not configured. Set ANTHROPIC_API_KEY in .env (or run `ant auth login`).');
      process.exit(2);
    }
  }
}
console.log(`\n${failed ? `✖ ${failed} check(s) failed` : '✔ all scenario checks passed'} (${selected.length} scenarios)`);
process.exit(failed ? 1 : 0);
