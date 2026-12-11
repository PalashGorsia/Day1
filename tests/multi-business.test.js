// One agent, several businesses: intent detection, clarification and switching mid-conversation.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { Agent } from '../src/core/agent.js';
import { ConversationStore } from '../src/core/memory.js';
import { LocalLLM } from '../src/core/llm/local.js';
import { createTestSystem, silentLogger, TOMORROW } from './helpers.js';

const tools = (res) => res.trace.map((t) => t.name);

describe('auto scope with the LLM (scripted model decisions)', () => {
  test('one prompt and tool set for all businesses; active business follows the tools used', async () => {
    let slotId;
    const { agent, llm } = await createTestSystem({
      steps: [
        { text: 'Happy to help! Are you looking to book a doctor, or to send flowers?' },
        { toolCalls: [{ name: 'searchFlowers', input: { query: 'red roses' } }] },
        { text: 'We have red roses. How many, and when?' },
        { toolCalls: [{ name: 'getAvailableSlots', input: { date: TOMORROW, speciality: 'Dermatology' } }] },
        (req, h) => { slotId = h.lastToolResult().data.doctors[0].slots[0].slotId; return { text: `Free at ${slotId}` }; },
      ],
    });
    const s = agent.startSession(); // default scope: auto
    const t1 = await agent.chat(s.id, 'I need something for tomorrow');
    assert.equal(t1.activeEnvironment, null, 'no business chosen yet — the model asked a question');
    assert.equal(t1.trace.length, 0);

    const req = llm.calls[0];
    assert.match(req.system.stable, /serving several businesses/);
    assert.match(req.system.stable, /CityCare Medical Clinic/);
    assert.match(req.system.stable, /Bloom & Petal Florist/);
    assert.match(req.system.stable, /ask one short clarifying question/);
    assert.deepEqual(req.tools.map((t) => t.name).sort(), ['bookAppointment', 'calculateOrderTotal', 'checkInventory', 'getAvailableSlots', 'getDoctorAvailability', 'getFlowerPrice', 'placeOrder', 'searchDoctors', 'searchFlowers'].sort());

    const t2 = await agent.chat(s.id, 'Flowers — red roses');
    assert.equal(t2.activeEnvironment, 'florist');
    assert.equal(t2.trace[0].environment, 'florist');

    const t3 = await agent.chat(s.id, 'Actually, first I need a dermatologist tomorrow');
    assert.equal(t3.activeEnvironment, 'clinic');
    // prompt and tools stayed identical across turns (cache-friendly, no mid-session swaps)
    assert.equal(llm.calls[3].system.stable, req.system.stable);
    assert.deepEqual(llm.calls[3].tools, req.tools);
  });

  test('a session can still be pinned to one business', async () => {
    const { agent, llm } = await createTestSystem({ steps: [{ text: 'Hi' }] });
    await agent.chat(agent.startSession('florist').id, 'hello');
    assert.doesNotMatch(llm.calls[0].system.stable, /CityCare/);
    assert.ok(llm.calls[0].tools.every((t) => !/Doctor|Appointment|Slots/.test(t.name)));
  });
});

describe('auto scope in local mode (no API key)', () => {
  async function localAuto() {
    const sys = await createTestSystem();
    const agent = new Agent({ llm: new LocalLLM({ environments: sys.environments }), store: new ConversationStore(sys.db), environments: sys.environments, db: sys.db, clock: sys.clock, logger: silentLogger });
    const id = agent.startSession('auto').id;
    return { ...sys, say: (t) => agent.chat(id, t) };
  }

  test('detects the business from the request', async () => {
    let { say } = await localAuto();
    const a = await say('Book me an appointment with a dermatologist tomorrow.');
    assert.equal(a.activeEnvironment, 'clinic');
    assert.deepEqual(tools(a), ['getAvailableSlots']);
    ({ say } = await localAuto());
    const b = await say('I want to send 12 red roses tomorrow.');
    assert.equal(b.activeEnvironment, 'florist');
    assert.equal(tools(b)[0], 'searchFlowers');
    ({ say } = await localAuto());
    const c = await say('I have a bad rash on my arm');
    assert.equal(c.activeEnvironment, 'clinic');
  });

  test('unclear request → clarifying question, then uses the earlier details', async () => {
    const { say } = await localAuto();
    const t1 = await say('I need something for tomorrow');
    assert.equal(t1.trace.length, 0);
    assert.match(t1.reply, /doctor appointments/);
    assert.match(t1.reply, /flower deliveries/);
    const t2 = await say('a dermatologist please');
    assert.equal(t2.activeEnvironment, 'clinic');
    assert.equal(t2.trace[0].input.date, TOMORROW, '"tomorrow" from the first message was kept');
  });

  test('weak hint ("for my daughter") → asks instead of guessing', async () => {
    const { say } = await localAuto();
    const t = await say('I need something for my daughter');
    assert.equal(t.trace.length, 0);
    assert.match(t.reply, /Just to make sure/);
  });

  test('unrelated request is declined with what the agent can do', async () => {
    const { say } = await localAuto();
    const t = await say("What's the weather like?");
    assert.equal(t.trace.length, 0);
    assert.match(t.reply, /not sure I understood/);
  });

  test('switches business mid-conversation and keeps each thread separate', async () => {
    const { say, db } = await localAuto();
    await say('Book me a dermatologist tomorrow, the earliest slot.');
    const t2 = await say('Patient Jane Doe, 555-123-4567, born 1990-04-02');
    assert.equal(t2.trace.at(-1).confirmation, 'pending');
    await say('yes');
    assert.equal(db.prepare('SELECT COUNT(*) n FROM clinic_appointments').get().n, 1);

    const t4 = await say('Also send 6 sunflowers to her on Friday');
    assert.equal(t4.activeEnvironment, 'florist');
    assert.ok(t4.trace.every((t) => t.environment === 'florist'));
    assert.equal(t4.trace.find((t) => t.name === 'calculateOrderTotal').input.deliveryDate, '2026-12-18', 'the clinic date (tomorrow) did not leak into the order');
    assert.match(t4.reply, /recipient's name/);
  });

  test('one message for two businesses: handles the first, then offers the second', async () => {
    const { say, db } = await localAuto();
    const t1 = await say('Book a dermatologist tomorrow at the earliest time and send 12 red roses to my wife tomorrow');
    assert.equal(t1.activeEnvironment, 'clinic');
    assert.match(t1.reply, /I'll also help you with ordering flower deliveries/);
    const t2 = await say('Patient Jane Doe, 555-123-4567, born 1990-04-02');
    assert.equal(t2.trace.at(-1).confirmation, 'pending');
    const t3 = await say('yes');
    assert.match(t3.reply, /APT-/);
    assert.match(t3.reply, /Shall we move on to ordering flower deliveries/);
    const t4 = await say('yes');
    assert.equal(t4.activeEnvironment, 'florist');
    assert.deepEqual(tools(t4).slice(0, 3), ['searchFlowers', 'checkInventory', 'getFlowerPrice']);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM florist_orders').get().n, 0, 'nothing ordered without details + confirmation');
  });

  test('thanks after a booking gets a friendly close', async () => {
    const { say } = await localAuto();
    await say('hi');
    const t = await say('thanks!');
    assert.match(t.reply, /anything else/i);
  });
});
