// Backend tests for the florist environment: search, stock, pricing, totals, orders.
import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import * as florist from '../src/environments/florist/service.js';
import { createClock } from '../src/core/clock.js';
import { createTestSystem, TODAY, TOMORROW } from './helpers.js';

const details = { recipientName: 'Mary Smith', deliveryAddress: '12 Rose Lane, Springfield 62704', customerName: 'John Smith', customerPhone: '555-987-6543' };

describe('florist backend', () => {
  let db, clock;
  before(async () => ({ db, clock } = await createTestSystem()));

  test('searchFlowers understands free text like "red roses"', () => {
    const res = florist.searchFlowers(db, { query: 'red roses' });
    assert.deepEqual(res.flowers.map((f) => f.flowerId), ['F-ROSE-RED']);
    assert.equal(res.flowers[0].unitPrice, undefined, 'prices come from getFlowerPrice');
  });

  test('searchFlowers by occasion and no-match fallback', () => {
    assert.ok(florist.searchFlowers(db, { occasion: 'birthday' }).flowers.length >= 3);
    const none = florist.searchFlowers(db, { query: 'cactus' });
    assert.equal(none.flowers.length, 0);
    assert.ok(none.inStockCatalogue.every((f) => f.inStock));
  });

  test('checkInventory reports out-of-stock with alternatives', () => {
    const res = florist.checkInventory(db, clock, { flowerId: 'F-LILY-WHITE', quantity: 12 });
    assert.equal(res.sufficient, false);
    assert.equal(res.available, 0);
    assert.ok(res.alternatives.length > 0);
    assert.ok(res.alternatives.every((a) => a.available >= 12));
  });

  test('checkInventory reports partial stock', () => {
    const res = florist.checkInventory(db, clock, { flowerId: 'F-ROSE-PINK', quantity: 12 });
    assert.equal(res.sufficient, false);
    assert.equal(res.available, 8);
  });

  test('getFlowerPrice applies bulk tiers', () => {
    assert.equal(florist.getFlowerPrice(db, { flowerId: 'F-ROSE-RED', quantity: 6 }).lineTotal, 21);
    assert.equal(florist.getFlowerPrice(db, { flowerId: 'F-ROSE-RED', quantity: 12 }).lineTotal, 39.9); // 42 - 5%
    assert.equal(florist.getFlowerPrice(db, { flowerId: 'F-ROSE-RED', quantity: 24 }).lineTotal, 75.6); // 84 - 10%
  });

  test('calculateOrderTotal computes discount, delivery and tax from the DB', () => {
    const t = florist.calculateOrderTotal(db, clock, { items: [{ flowerId: 'F-ROSE-RED', quantity: 12 }], deliveryDate: TOMORROW });
    assert.deepEqual([t.subtotal, t.discount, t.deliveryFee, t.tax, t.total], [42, 2.1, 7.99, 3.19, 51.08]);
    const big = florist.calculateOrderTotal(db, clock, { items: [{ flowerId: 'F-ROSE-RED', quantity: 36 }], deliveryDate: TOMORROW });
    assert.equal(big.deliveryFee, 0, 'free delivery over $100');
    const sameDay = florist.calculateOrderTotal(db, clock, { items: [{ flowerId: 'F-SUNFLOWER', quantity: 3 }], deliveryDate: TODAY });
    assert.equal(sameDay.deliveryFee, 14.99);
  });

  test('same-day cutoff and invalid dates are enforced', () => {
    const late = createClock({ timeZone: 'UTC', now: '2026-12-11T15:30:00Z' });
    assert.throws(() => florist.calculateOrderTotal(db, late, { items: [{ flowerId: 'F-SUNFLOWER', quantity: 3 }], deliveryDate: TODAY }), { code: 'SAME_DAY_CUTOFF_PASSED' });
    assert.throws(() => florist.calculateOrderTotal(db, clock, { items: [{ flowerId: 'F-SUNFLOWER', quantity: 3 }], deliveryDate: '2026-12-01' }), { code: 'DATE_IN_PAST' });
  });

  test('insufficient stock blocks the quote', () => {
    assert.throws(() => florist.calculateOrderTotal(db, clock, { items: [{ flowerId: 'F-ROSE-PINK', quantity: 12 }], deliveryDate: TOMORROW }),
      (err) => err.code === 'INSUFFICIENT_STOCK' && err.details.items[0].available === 8);
  });

  test('order validation catches bad delivery details', () => {
    assert.throws(() => florist.previewOrder(db, clock, { ...details, deliveryAddress: 'here', items: [{ flowerId: 'F-ROSE-RED', quantity: 1 }], deliveryDate: TOMORROW }), { code: 'INVALID_ORDER_DETAILS' });
    assert.throws(() => florist.previewOrder(db, clock, { ...details, customerPhone: 'call me', items: [{ flowerId: 'F-ROSE-RED', quantity: 1 }], deliveryDate: TOMORROW }), { code: 'INVALID_ORDER_DETAILS' });
  });

  test('placeOrder persists, decrements stock, is idempotent and blocks duplicates', () => {
    const before = florist.checkInventory(db, clock, { flowerId: 'F-ROSE-RED' }).available;
    const input = { ...details, items: [{ flowerId: 'F-ROSE-RED', quantity: 12 }], deliveryDate: TOMORROW, cardMessage: 'Happy anniversary!' };
    const order = florist.placeOrder(db, clock, input, { idempotencyKey: 'ord-1' });
    assert.equal(order.status, 'confirmed');
    assert.equal(order.total, 51.08);
    assert.equal(florist.checkInventory(db, clock, { flowerId: 'F-ROSE-RED' }).available, before - 12);

    const replay = florist.placeOrder(db, clock, input, { idempotencyKey: 'ord-1' });
    assert.equal(replay.reference, order.reference);
    assert.equal(replay.alreadyProcessed, true);

    assert.throws(() => florist.placeOrder(db, clock, input, { idempotencyKey: 'ord-2' }), { code: 'DUPLICATE_ORDER' });
    assert.equal(florist.checkInventory(db, clock, { flowerId: 'F-ROSE-RED' }).available, before - 12, 'stock only taken once');
    assert.equal(florist.getOrder(db, order.reference).items[0].quantity, 12);
  });
});
