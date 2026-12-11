import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../../src/http/app.js';
import { callTools, FakeProvider, routeTo, say } from '../helpers/fake-provider.js';
import { createWorld } from '../helpers/world.js';

let world: Awaited<ReturnType<typeof createWorld>>;
beforeAll(async () => { world = await createWorld(); });
afterAll(async () => world.close());
beforeEach(async () => world.reset());

describe('POST /api/v1/chat', () => {
  it('returns a reply and session id', async () => {
    const app = createApp(world.orchestrator(new FakeProvider([routeTo('smalltalk'), say('Hello! Clinic or flowers?')])));
    const res = await request(app).post('/api/v1/chat').send({ message: 'hi' });
    expect(res.status).toBe(200);
    expect(res.body.reply).toBe('Hello! Clinic or flowers?');
    expect(res.body.sessionId).toHaveLength(21);
    const hist = await request(app).get(`/api/v1/sessions/${res.body.sessionId}`);
    expect(hist.body.messages).toHaveLength(2);
  });

  it('validates the body', async () => {
    const app = createApp(world.orchestrator(new FakeProvider([])));
    const res = await request(app).post('/api/v1/chat').send({ message: '' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('ignores client-chosen session ids', async () => {
    const app = createApp(world.orchestrator(new FakeProvider([routeTo('smalltalk'), say('hi')])));
    const res = await request(app).post('/api/v1/chat').send({ sessionId: 'attacker-chosen-id', message: 'hi' });
    expect(res.body.sessionId).not.toBe('attacker-chosen-id');
  });

  it('returns 503 when the LLM is not configured', async () => {
    const res = await request(createApp(null)).post('/api/v1/chat').send({ message: 'hi' });
    expect(res.status).toBe(503);
  });

  it('lists bookings for a session without leaking phone numbers', async () => {
    const day = (await import('../helpers/world.js')).futureDate(2);
    const llm = new FakeProvider([routeTo('florist'), callTools(['update_booking_details', { fields: { occasion: 'birthday', product: 'sunflower', quantity: 1, fulfilment: 'pickup', date: day, timeWindow: 'evening', customerName: 'Priya', phone: '9876500000' } }]), say('Confirm?')]);
    const app = createApp(world.orchestrator(llm));
    const t1 = await request(app).post('/api/v1/chat').send({ message: 'sunflowers' });
    llm.queue(callTools(['confirm_and_book', {}]), say('Done'));
    await request(app).post('/api/v1/chat').send({ sessionId: t1.body.sessionId, message: 'yes' });
    const list = await request(app).get(`/api/v1/bookings?sessionId=${t1.body.sessionId}`);
    expect(list.body).toHaveLength(1);
    expect(JSON.stringify(list.body)).not.toContain('9876500000');
  });
});
