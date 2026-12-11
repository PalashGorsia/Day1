// HTTP-level tests: chat API, session transcript, backend REST endpoints and error mapping.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { openDatabase } from '../src/db/database.js';
import { createClock } from '../src/core/clock.js';
import { ScriptedLLM } from '../src/core/llm/scripted.js';
import { NOW, TOMORROW, silentLogger } from './helpers.js';

describe('HTTP API', () => {
  let server, base, llm;
  before(async () => {
    llm = new ScriptedLLM();
    const { app } = await createApp({ db: openDatabase(':memory:'), clock: createClock({ timeZone: 'UTC', now: NOW }), llm, logger: silentLogger, defaultEnvironment: 'clinic' });
    server = app.listen(0);
    base = `http://localhost:${server.address().port}`;
  });
  after(() => server.close());

  const get = async (p) => { const r = await fetch(base + p); return { status: r.status, body: await r.json() }; };
  const post = async (p, b, headers = {}) => {
    const r = await fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(b) });
    return { status: r.status, body: await r.json() };
  };

  test('lists scopes: auto (all businesses) and one per business', async () => {
    const { body } = await get('/api/environments');
    assert.equal(body.default, 'clinic');
    const auto = body.scopes.find((s) => s.id === 'auto');
    assert.equal(auto.multi, true);
    assert.deepEqual(auto.businesses.map((b) => b.id), ['clinic', 'florist']);
    const florist = auto.businesses.find((b) => b.id === 'florist');
    assert.deepEqual(florist.tools.map((t) => t.name), ['searchFlowers', 'checkInventory', 'getFlowerPrice', 'calculateOrderTotal', 'placeOrder']);
    assert.equal(florist.tools.find((t) => t.name === 'placeOrder').requiresConfirmation, true);
    assert.ok(body.scopes.some((s) => s.id === 'florist' && !s.multi));
  });

  test('chat creates a session, runs tools and returns a trace; transcript is retrievable', async () => {
    llm.push({ toolCalls: [{ name: 'searchFlowers', input: { query: 'sunflowers' } }] }, { text: 'We have sunflowers!' });
    const { status, body } = await post('/api/chat', { environment: 'florist', message: 'Do you have sunflowers?' });
    assert.equal(status, 200);
    assert.equal(body.environment, 'florist');
    assert.equal(body.reply, 'We have sunflowers!');
    assert.equal(body.trace[0].name, 'searchFlowers');

    const t = await get(`/api/sessions/${body.sessionId}`);
    assert.deepEqual(t.body.transcript.map((x) => x.type), ['message', 'tool_call', 'tool_result', 'message']);
  });

  test('chat input validation', async () => {
    assert.equal((await post('/api/chat', { message: '' })).status, 400);
    assert.equal((await post('/api/chat', { sessionId: 'missing', message: 'hi' })).status, 404);
    assert.equal((await post('/api/sessions', { environment: 'bakery' })).status, 400);
  });

  test('backend REST endpoints and conflict mapping', async () => {
    const slots = await get(`/api/clinic/slots?date=${TOMORROW}&speciality=ENT`);
    assert.equal(slots.status, 200);
    const avail = await get('/api/clinic/doctors/D-FISCHER/availability?days=10');
    assert.ok(avail.body.availableDays.length > 0);

    const s = (await get(`/api/clinic/slots?date=${TOMORROW}&speciality=Pediatrics`)).body.doctors[0].slots[0];
    const appt = { slotId: s.slotId, patientName: 'Kid Doe', patientPhone: '555-765-4321', patientDateOfBirth: '2019-03-03' };
    assert.equal((await post('/api/clinic/appointments', appt, { 'Idempotency-Key': 'x1' })).status, 201);
    assert.equal((await post('/api/clinic/appointments', { ...appt, patientPhone: '555-000-9999' })).status, 409);

    const quote = await post('/api/florist/quotes', { items: [{ flowerId: 'F-TULIP-RED', quantity: 30 }], deliveryDate: TOMORROW });
    assert.equal(quote.body.discount, 7.5);
    assert.equal((await get('/api/florist/flowers/F-NOPE/price')).status, 404);
  });
});
