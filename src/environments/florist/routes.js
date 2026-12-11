// Florist REST API — the same backend operations the agent tools use.
import express from 'express';
import * as svc from './service.js';

export function routes({ db, clock, wrap }) {
  const r = express.Router();
  r.get('/flowers', wrap((req) => svc.searchFlowers(db, {
    query: req.query.q, color: req.query.color, category: req.query.category, occasion: req.query.occasion,
    inStockOnly: req.query.inStockOnly === 'true',
  })));
  r.get('/flowers/:id/inventory', wrap((req) => svc.checkInventory(db, clock, {
    flowerId: req.params.id, quantity: req.query.quantity ? Number(req.query.quantity) : undefined, deliveryDate: req.query.deliveryDate,
  })));
  r.get('/flowers/:id/price', wrap((req) => svc.getFlowerPrice(db, { flowerId: req.params.id, quantity: req.query.quantity ? Number(req.query.quantity) : 1 })));
  r.post('/quotes', wrap((req) => svc.calculateOrderTotal(db, clock, req.body || {})));
  r.get('/orders', wrap(() => ({ orders: svc.listOrders(db) })));
  r.get('/orders/:reference', wrap((req) => svc.getOrder(db, req.params.reference)));
  r.post('/orders', wrap((req) => svc.placeOrder(db, clock, req.body || {}, { idempotencyKey: req.get('Idempotency-Key') }), 201));
  return r;
}
