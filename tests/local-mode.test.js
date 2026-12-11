// Local mode (no API key): rule-based LLM substitute driving the real agent, tools and DB.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { Agent } from '../src/core/agent.js';
import { ConversationStore } from '../src/core/memory.js';
import { LocalLLM } from '../src/core/llm/local.js';
import { createLLM } from '../src/core/llm/index.js';
import { extractDate, extractDob, extractTime, extractPhone, extractNameAfter, extractLeadingName } from '../src/core/nlu.js';
import { createTestSystem, silentLogger, TODAY, TOMORROW } from './helpers.js';

async function localSystem() {
  const sys = await createTestSystem();
  const llm = new LocalLLM({ environments: sys.environments });
  const agent = new Agent({ llm, store: new ConversationStore(sys.db), environments: sys.environments, db: sys.db, clock: sys.clock, logger: silentLogger });
  const converse = async (envId) => {
    const id = agent.startSession(envId).id;
    return (text) => agent.chat(id, text);
  };
  return { ...sys, agent, converse };
}

const tools = (res) => res.trace.map((t) => t.name);

describe('local mode — text understanding', () => {
  test('dates', () => {
    assert.equal(extractDate('tomorrow please', TODAY), TOMORROW);
    assert.equal(extractDate('day after tomorrow', TODAY), '2026-12-13');
    assert.equal(extractDate('next Monday', TODAY), '2026-12-14');
    assert.equal(extractDate('on friday', TODAY), '2026-12-18');
    assert.equal(extractDate('15 December', TODAY), '2026-12-15');
    assert.equal(extractDate('Jan 3rd', TODAY), '2027-01-03');
    assert.equal(extractDate('2026-12-20', TODAY), '2026-12-20');
  });

  test('date of birth is separated from the appointment date', () => {
    assert.deepEqual(extractDob('Jane, born 2 April 1990, tomorrow', TODAY).dob, '1990-04-02');
    assert.equal(extractDob('DOB: 1990-04-02. Reason: rash', TODAY).dob, '1990-04-02');
    assert.equal(extractDob('Jane Doe, 555-123-4567, 1985-07-14', TODAY).dob, '1985-07-14');
    assert.equal(extractDob('tomorrow at 3pm', TODAY).dob, null);
  });

  test('times, phones and names', () => {
    assert.deepEqual(extractTime('at 2:30 pm'), { time: '14:30' });
    assert.deepEqual(extractTime('14:00 works'), { time: '14:00' });
    assert.deepEqual(extractTime('the earliest one'), { earliest: true });
    assert.deepEqual(extractTime('something in the morning'), { period: 'morning' });
    assert.equal(extractPhone('call +1 (555) 123-4567 thanks'), '+1 (555) 123-4567');
    assert.equal(extractPhone('born 1990-04-02, zip 62704'), null);
    assert.equal(extractNameAfter("I'm John Smith, phone 555", ["i'm"]), 'John Smith');
    assert.equal(extractNameAfter('book for Friday', ['for']), null);
    assert.equal(extractLeadingName('14:00 please. Jane Doe, 555-123-4567'), 'Jane Doe');
  });

  test('auto provider: local without credentials', () => {
    const saved = { ...process.env };
    delete process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_AUTH_TOKEN; delete process.env.ANTHROPIC_PROFILE;
    process.env.XDG_CONFIG_HOME = '/nonexistent-config-dir';
    try {
      assert.ok(createLLM({ provider: 'auto' }) instanceof LocalLLM);
      process.env.ANTHROPIC_API_KEY = 'sk-test';
      assert.equal(createLLM({ provider: 'auto' }).name, 'anthropic:claude-opus-5-5');
    } finally {
      process.env = saved;
    }
  });
});

describe('local mode — clinic conversations', () => {
  test('booking with details spread across turns and a time choice', async () => {
    const { converse, db } = await localSystem();
    const say = await converse('clinic');
    const t1 = await say('Book me an appointment with a dermatologist tomorrow.');
    assert.deepEqual(tools(t1), ['getAvailableSlots']);
    assert.match(t1.reply, /Which time/);
    const firstTime = t1.trace[0].output.doctors[0].slots[0].time;

    const t2 = await say(`${firstTime} please. Jane Doe, 555-123-4567`);
    assert.match(t2.reply, /date of birth/, 'asks only for what is missing');
    assert.doesNotMatch(t2.reply, /phone/);

    const t3 = await say('She was born 2 April 1990');
    assert.equal(t3.trace.at(-1).confirmation, 'pending');
    assert.match(t3.reply, /Shall I book it/);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM clinic_appointments').get().n, 0);

    const t4 = await say('yes');
    assert.equal(t4.trace[0].confirmation, 'executed');
    assert.match(t4.reply, /APT-20261212-/);
    const row = db.prepare('SELECT * FROM clinic_appointments').get();
    assert.deepEqual([row.patient_name, row.patient_dob, row.start_time], ['Jane Doe', '1990-04-02', firstTime]);
  });

  test('declining a preview books nothing and accepts changes', async () => {
    const { converse, db } = await localSystem();
    const say = await converse('clinic');
    const t1 = await say('GP tomorrow, earliest slot, patient Ana Ruiz, 555-333-4444, DOB 1985-01-20');
    assert.equal(t1.trace.at(-1).confirmation, 'pending');
    const t2 = await say('No');
    assert.match(t2.reply, /nothing has been booked/);
    const later = t1.trace[0].output.doctors[0].slots[1].time;
    const t3 = await say(`make it ${later} instead`);
    assert.equal(t3.trace.at(-1).input.slotId.endsWith(later.replace(':', '')), true);
    await say('yes, book it');
    assert.equal(db.prepare('SELECT start_time FROM clinic_appointments').get().start_time, later);
  });

  test('doctor by name → next availability', async () => {
    const { converse } = await localSystem();
    const say = await converse('clinic');
    const res = await say('When is Dr. Gomez next available?');
    assert.deepEqual(tools(res), ['searchDoctors', 'getDoctorAvailability']);
    assert.match(res.reply, /Dr\. Maria Gomez/);
  });

  test('sample prompts and out-of-scope', async () => {
    const { converse } = await localSystem();
    let say = await converse('clinic');
    assert.match((await say('Which doctors do you have for children?')).reply, /Kenji Tanaka/);
    say = await converse('clinic');
    assert.match((await say('I need a skin doctor on Sunday.')).reply, /closed on Sundays/);
    say = await converse('clinic');
    const r = await say('Send flowers to my mom');
    assert.match(r.reply, /only help with doctor appointments/);
    assert.equal(r.trace.length, 0);
  });
});

describe('local mode — florist conversations', () => {
  test('order with all details in one message, then confirm', async () => {
    const { converse, db } = await localSystem();
    const say = await converse('florist');
    const t1 = await say('Send a dozen yellow roses on Friday to Priya Shah at 44 Park Avenue, Mumbai 400001. I am Raj Shah, 98200 12345. Card: Happy birthday! Morning please.');
    assert.deepEqual(tools(t1), ['searchFlowers', 'checkInventory', 'getFlowerPrice', 'calculateOrderTotal', 'placeOrder']);
    const preview = t1.trace.at(-1).input;
    assert.deepEqual(
      [preview.items[0].quantity, preview.deliveryDate, preview.recipientName, preview.customerName, preview.cardMessage, preview.deliveryWindow],
      [12, '2026-12-18', 'Priya Shah', 'Raj Shah', 'Happy birthday!', 'morning'],
    );
    const t2 = await say('Yes please');
    assert.match(t2.reply, /ORD-20261218-/);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM florist_orders').get().n, 1);
  });

  test('ambiguous flower → options with prices; partial stock → alternatives', async () => {
    const { converse } = await localSystem();
    let say = await converse('florist');
    const t = await say('How much would 30 tulips cost?');
    assert.match(t.reply, /Red Tulip/);
    assert.match(t.reply, /Pink Tulip/);
    assert.match(t.reply, /10% bulk discount/);
    say = await converse('florist');
    const p = await say('12 pink roses for tomorrow');
    assert.match(p.reply, /only have 8/);
  });

  test('occasion browsing and greeting', async () => {
    const { converse } = await localSystem();
    const say = await converse('florist');
    assert.match((await say('hi')).reply, /Fern/);
    const r = await say('What do you have for a birthday?');
    assert.deepEqual(tools(r), ['searchFlowers']);
    assert.match(r.reply, /Sunflower/);
  });
});
