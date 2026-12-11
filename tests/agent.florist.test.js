// End-to-end agent tests (florist).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createTestSystem, TOMORROW, traceOf } from './helpers.js';

const orderInput = {
  items: [{ flowerId: 'F-ROSE-RED', quantity: 12 }],
  deliveryDate: TOMORROW,
  recipientName: 'Mary Smith',
  deliveryAddress: '12 Rose Lane, Springfield 62704',
  customerName: 'John Smith',
  customerPhone: '555-987-6543',
  cardMessage: 'Happy anniversary!',
};

describe('florist agent', () => {
  test('12 red roses tomorrow: inventory, price, details, total, confirm, place order', async () => {
    const { agent, db, llm } = await createTestSystem({
      steps: [
        { toolCalls: [{ name: 'searchFlowers', input: { query: 'red roses' } }] },
        (req, h) => {
          const id = h.lastToolResult().data.flowers[0].flowerId;
          // independent lookups in parallel
          return { toolCalls: [
            { name: 'checkInventory', input: { flowerId: id, quantity: 12, deliveryDate: TOMORROW } },
            { name: 'getFlowerPrice', input: { flowerId: id, quantity: 12 } },
          ] };
        },
        (req, h) => {
          const [inv, price] = h.lastToolResults();
          assert.equal(inv.data.sufficient, true);
          return { text: `In stock! 12 red roses are $${price.data.lineTotal}. Who are they for, the delivery address, and your name and phone?` };
        },
        // turn 2
        { toolCalls: [{ name: 'calculateOrderTotal', input: { items: orderInput.items, deliveryDate: TOMORROW } }] },
        { toolCalls: [{ name: 'placeOrder', input: orderInput }] },
        (req, h) => {
          const r = h.lastToolResult().data;
          assert.equal(r.status, 'awaiting_confirmation');
          assert.equal(r.summary.total, 51.08);
          return { text: `Total $${r.summary.total}. Shall I place the order?` };
        },
        // turn 3
        { toolCalls: [{ name: 'placeOrder', input: orderInput }] },
        (req, h) => ({ text: `Order placed, reference ${h.lastToolResult().data.reference}.` }),
      ],
    });

    const s = agent.startSession('florist');
    const t1 = await agent.chat(s.id, 'I want to send 12 red roses tomorrow.');
    assert.deepEqual(t1.trace.map((t) => t.name), ['searchFlowers', 'checkInventory', 'getFlowerPrice']);
    // both parallel results were returned in a single user message
    const parallelResults = llm.calls[2].messages.at(-1).content;
    assert.equal(parallelResults.filter((b) => b.type === 'tool_result').length, 2);
    assert.match(llm.calls[0].system.stable, /Bloom & Petal/);

    const t2 = await agent.chat(s.id, "They're for Mary Smith at 12 Rose Lane, Springfield 62704. I'm John Smith, 555-987-6543. Card: Happy anniversary!");
    assert.equal(traceOf(t2, 'placeOrder')[0].confirmation, 'pending');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM florist_orders').get().n, 0);

    const stockBefore = db.prepare("SELECT stock FROM florist_flowers WHERE id = 'F-ROSE-RED'").get().stock;
    const t3 = await agent.chat(s.id, 'Yes please');
    assert.equal(traceOf(t3, 'placeOrder')[0].confirmation, 'executed');
    assert.match(t3.reply, /ORD-20261212-/);
    const order = db.prepare('SELECT * FROM florist_orders').get();
    assert.equal(order.total, 51.08);
    assert.equal(order.card_message, 'Happy anniversary!');
    assert.equal(db.prepare("SELECT stock FROM florist_flowers WHERE id = 'F-ROSE-RED'").get().stock, stockBefore - 12);
  });

  test('duplicate order: repeating the confirmed order is blocked by the backend', async () => {
    const { agent, db } = await createTestSystem({
      steps: [
        { toolCalls: [{ name: 'placeOrder', input: orderInput }] }, { text: 'Confirm?' },
        { toolCalls: [{ name: 'placeOrder', input: orderInput }] }, { text: 'Placed.' },
        // user says "yes" again; model re-sends the same order
        { toolCalls: [{ name: 'placeOrder', input: orderInput }] },
        (req, h) => {
          assert.equal(h.lastToolResult().data.error.code, 'DUPLICATE_ORDER');
          return { text: 'That order is already placed.' };
        },
      ],
    });
    const s = agent.startSession('florist');
    await agent.chat(s.id, 'Send 12 red roses tomorrow to Mary Smith ...');
    await agent.chat(s.id, 'Yes');
    const t3 = await agent.chat(s.id, 'Yes');
    assert.equal(t3.trace[0].isError, true);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM florist_orders').get().n, 1);
  });

  test('out of stock: white lilies → alternatives offered', async () => {
    const { agent } = await createTestSystem({
      steps: [
        { toolCalls: [{ name: 'searchFlowers', input: { query: 'white lilies' } }] },
        (req, h) => ({ toolCalls: [{ name: 'checkInventory', input: { flowerId: h.lastToolResult().data.flowers[0].flowerId, quantity: 12 } }] }),
        (req, h) => {
          const r = h.lastToolResult().data;
          assert.equal(r.sufficient, false);
          return { text: `White lilies are out of stock. I can offer ${r.alternatives.map((a) => a.name).join(' or ')}.` };
        },
      ],
    });
    const s = agent.startSession('florist');
    const res = await agent.chat(s.id, 'Can I get 12 white lilies?');
    assert.match(res.reply, /Stargazer Lily|White Rose/);
  });

  test('invalid request: quantity over limit is rejected by schema validation', async () => {
    const { agent } = await createTestSystem({
      steps: [
        { toolCalls: [{ name: 'getFlowerPrice', input: { flowerId: 'F-ROSE-RED', quantity: 5000 } }] },
        (req, h) => {
          assert.match(h.lastToolResult().data.error.message, /quantity must be <= 200/);
          return { text: 'We can deliver at most 200 stems per flower.' };
        },
      ],
    });
    const s = agent.startSession('florist');
    const res = await agent.chat(s.id, 'Price for 5000 roses?');
    assert.equal(res.trace[0].isError, true);
  });
});
