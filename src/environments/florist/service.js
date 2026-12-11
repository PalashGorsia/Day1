// Florist backend layer: catalogue, inventory, pricing, order validation and persistence.
import { BusinessError } from '../../core/errors.js';
import { transaction } from '../../db/database.js';
import { findOperation, recordOperation, makeReference } from '../../db/operations.js';
import { weekday } from '../../core/clock.js';

export const PRICING = {
  currency: 'USD',
  bulkTiers: [ // per line item, highest matching tier applies
    { minQuantity: 24, rate: 0.10 },
    { minQuantity: 12, rate: 0.05 },
  ],
  standardDeliveryFee: 7.99,
  sameDayDeliveryFee: 14.99,
  freeDeliveryThreshold: 100, // subtotal after discounts, standard delivery only
  taxRate: 0.08,
  sameDayCutoff: '14:00',
  maxDaysAhead: 30,
  maxQuantityPerLine: 200,
  duplicateWindowMinutes: 30,
};

export const DELIVERY_WINDOWS = {
  morning: { label: 'Morning (09:00-12:00)', ends: '12:00' },
  afternoon: { label: 'Afternoon (12:00-17:00)', ends: '17:00' },
  evening: { label: 'Evening (17:00-20:00)', ends: '20:00' },
};

export function setupSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS florist_flowers (
      id          TEXT PRIMARY KEY,
      name        TEXT NOT NULL,
      color       TEXT NOT NULL,
      category    TEXT NOT NULL,
      description TEXT,
      occasions   TEXT NOT NULL DEFAULT '',
      unit        TEXT NOT NULL DEFAULT 'stem',
      unit_price  REAL NOT NULL CHECK (unit_price >= 0),
      stock       INTEGER NOT NULL CHECK (stock >= 0),
      active      INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS florist_orders (
      id               INTEGER PRIMARY KEY AUTOINCREMENT,
      reference        TEXT NOT NULL UNIQUE,
      customer_name    TEXT NOT NULL,
      customer_phone   TEXT NOT NULL,
      recipient_name   TEXT NOT NULL,
      delivery_address TEXT NOT NULL,
      delivery_date    TEXT NOT NULL,
      delivery_window  TEXT NOT NULL,
      card_message     TEXT,
      signature        TEXT NOT NULL,     -- canonical order content, used to block accidental duplicates
      subtotal         REAL NOT NULL,
      discount         REAL NOT NULL,
      delivery_fee     REAL NOT NULL,
      tax              REAL NOT NULL,
      total            REAL NOT NULL,
      status           TEXT NOT NULL DEFAULT 'confirmed',
      created_at       TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_orders_signature ON florist_orders(signature, created_at);
    CREATE TABLE IF NOT EXISTS florist_order_items (
      order_id   INTEGER NOT NULL REFERENCES florist_orders(id),
      flower_id  TEXT NOT NULL REFERENCES florist_flowers(id),
      quantity   INTEGER NOT NULL CHECK (quantity > 0),
      unit_price REAL NOT NULL,
      discount   REAL NOT NULL,
      line_total REAL NOT NULL,
      PRIMARY KEY (order_id, flower_id)
    );
  `);
}

// ---------- helpers ----------
const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const norm = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
const singular = (w) => (w.endsWith('ies') ? `${w.slice(0, -3)}y` : w.endsWith('es') && !w.endsWith('ses') ? w.slice(0, -1) : w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);
const STOP_WORDS = new Set(['a', 'an', 'the', 'some', 'of', 'for', 'and', 'with', 'flower', 'flowers', 'bouquet', 'stem', 'stems', 'i', 'want', 'to', 'send', 'me', 'my']);

function flowerView(f) {
  return {
    flowerId: f.id, name: f.name, color: f.color, category: f.category, unit: f.unit,
    description: f.description, occasions: f.occasions ? f.occasions.split(',') : [], inStock: f.stock > 0,
  };
}

function getFlower(db, flowerId) {
  const f = db.prepare('SELECT * FROM florist_flowers WHERE id = ? AND active = 1').get(flowerId);
  if (!f) {
    throw new BusinessError('FLOWER_NOT_FOUND', `No flower with id "${flowerId}". Use searchFlowers to find valid flower IDs.`);
  }
  return f;
}

function alternativesFor(db, flower, quantity) {
  return db.prepare('SELECT * FROM florist_flowers WHERE active = 1 AND id != ? AND stock >= ? AND (color = ? OR category = ?) ORDER BY (category = ?) DESC, (color = ?) DESC, name')
    .all(flower.id, quantity || 1, flower.color, flower.category, flower.category, flower.color)
    .slice(0, 5)
    .map((f) => ({ flowerId: f.id, name: f.name, color: f.color, category: f.category, available: f.stock, unitPrice: f.unit_price }));
}

function lineDiscountRate(quantity) {
  return PRICING.bulkTiers.find((t) => quantity >= t.minQuantity)?.rate ?? 0;
}

function assertDeliveryDate(clock, date, window) {
  if (!clock.isValidDate(date)) throw new BusinessError('INVALID_DATE', `"${date}" is not a valid date. Use YYYY-MM-DD.`);
  const today = clock.today();
  if (date < today) throw new BusinessError('DATE_IN_PAST', `${date} is in the past (today is ${today}).`);
  const last = clock.addDays(today, PRICING.maxDaysAhead);
  if (date > last) throw new BusinessError('DATE_TOO_FAR', `Deliveries can be scheduled up to ${PRICING.maxDaysAhead} days ahead (until ${last}).`);
  if (date === today) {
    const now = clock.nowTime();
    if (now >= PRICING.sameDayCutoff) {
      throw new BusinessError('SAME_DAY_CUTOFF_PASSED', `Same-day delivery must be ordered before ${PRICING.sameDayCutoff}. The earliest delivery is ${clock.addDays(today, 1)}.`, { earliestDate: clock.addDays(today, 1) });
    }
    if (window && DELIVERY_WINDOWS[window] && now >= DELIVERY_WINDOWS[window].ends) {
      throw new BusinessError('WINDOW_PASSED', `The ${window} delivery window today has already passed. Choose a later window or another day.`);
    }
  }
}

function mergeItems(items) {
  const merged = new Map();
  for (const it of items || []) merged.set(it.flowerId, (merged.get(it.flowerId) || 0) + Number(it.quantity));
  return [...merged.entries()].map(([flowerId, quantity]) => ({ flowerId, quantity }));
}

// ---------- operations ----------
export function searchFlowers(db, { query, color, category, occasion, inStockOnly = false } = {}) {
  let flowers = db.prepare('SELECT * FROM florist_flowers WHERE active = 1 ORDER BY category, name').all();
  const fields = (f) => [f.name, f.color, f.category, f.occasions.replaceAll(',', ' '), f.description].map(norm).join(' ').split(' ').map(singular);

  if (color) flowers = flowers.filter((f) => norm(f.color) === norm(color));
  if (category) flowers = flowers.filter((f) => singular(norm(f.category)) === singular(norm(category)));
  if (occasion) flowers = flowers.filter((f) => norm(f.occasions).includes(norm(occasion)));

  if (query) {
    const tokens = norm(query).split(' ').filter((t) => t && !STOP_WORDS.has(t) && !/^\d+$/.test(t)).map(singular);
    if (tokens.length) {
      const all = flowers.filter((f) => tokens.every((t) => fields(f).includes(t)));
      flowers = all.length ? all : flowers.filter((f) => tokens.some((t) => fields(f).includes(t)));
    }
  }
  if (inStockOnly) flowers = flowers.filter((f) => f.stock > 0);

  if (!flowers.length) {
    const suggestions = db.prepare('SELECT * FROM florist_flowers WHERE active = 1 AND stock > 0 ORDER BY category, name').all();
    return { flowers: [], message: 'No flowers matched that search.', inStockCatalogue: suggestions.map(flowerView) };
  }
  return { flowers: flowers.map(flowerView) };
}

export function checkInventory(db, clock, { flowerId, quantity, deliveryDate }) {
  const f = getFlower(db, flowerId);
  if (deliveryDate) assertDeliveryDate(clock, deliveryDate);
  const requested = quantity ?? null;
  const sufficient = requested == null ? f.stock > 0 : f.stock >= requested;
  return {
    flowerId: f.id,
    name: f.name,
    unit: f.unit,
    available: f.stock,
    ...(requested != null ? { requested } : {}),
    sufficient,
    ...(sufficient ? {} : {
      message: f.stock === 0 ? `${f.name} is out of stock.` : `Only ${f.stock} ${f.unit}s of ${f.name} available.`,
      alternatives: alternativesFor(db, f, requested || 1),
    }),
  };
}

export function getFlowerPrice(db, { flowerId, quantity = 1 }) {
  const f = getFlower(db, flowerId);
  const rate = lineDiscountRate(quantity);
  const lineSubtotal = round2(f.unit_price * quantity);
  const discount = round2(lineSubtotal * rate);
  return {
    flowerId: f.id,
    name: f.name,
    unit: f.unit,
    unitPrice: f.unit_price,
    currency: PRICING.currency,
    quantity,
    lineSubtotal,
    bulkDiscountRate: rate,
    bulkDiscount: discount,
    lineTotal: round2(lineSubtotal - discount),
    bulkDiscountTiers: PRICING.bulkTiers.map((t) => `${Math.round(t.rate * 100)}% off ${t.minQuantity}+ of the same flower`),
  };
}

/** Price a full order from the database (never from caller-supplied prices). */
export function calculateOrderTotal(db, clock, { items, deliveryDate, deliveryWindow }) {
  const merged = mergeItems(items);
  if (!merged.length) throw new BusinessError('EMPTY_ORDER', 'The order has no items.');
  assertDeliveryDate(clock, deliveryDate, deliveryWindow);

  const lines = [];
  const problems = [];
  for (const { flowerId, quantity } of merged) {
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > PRICING.maxQuantityPerLine) {
      throw new BusinessError('INVALID_QUANTITY', `Quantity for ${flowerId} must be between 1 and ${PRICING.maxQuantityPerLine}.`);
    }
    const f = getFlower(db, flowerId);
    if (f.stock < quantity) {
      problems.push({ flowerId, name: f.name, requested: quantity, available: f.stock, alternatives: alternativesFor(db, f, quantity) });
      continue;
    }
    const price = getFlowerPrice(db, { flowerId, quantity });
    lines.push({ flowerId, name: f.name, quantity, unit: f.unit, unitPrice: f.unit_price, lineSubtotal: price.lineSubtotal, discount: price.bulkDiscount, lineTotal: price.lineTotal });
  }
  if (problems.length) {
    throw new BusinessError('INSUFFICIENT_STOCK', `Not enough stock for: ${problems.map((p) => `${p.name} (requested ${p.requested}, available ${p.available})`).join(', ')}.`, { items: problems });
  }

  const subtotal = round2(lines.reduce((s, l) => s + l.lineSubtotal, 0));
  const discount = round2(lines.reduce((s, l) => s + l.discount, 0));
  const afterDiscount = round2(subtotal - discount);
  const sameDay = deliveryDate === clock.today();
  const deliveryFee = sameDay ? PRICING.sameDayDeliveryFee : afterDiscount >= PRICING.freeDeliveryThreshold ? 0 : PRICING.standardDeliveryFee;
  const tax = round2(afterDiscount * PRICING.taxRate);
  return {
    currency: PRICING.currency,
    items: lines,
    subtotal,
    discount,
    deliveryFee,
    deliveryType: sameDay ? 'same-day' : 'standard',
    tax,
    taxRate: PRICING.taxRate,
    total: round2(afterDiscount + deliveryFee + tax),
    deliveryDate,
    deliveryWeekday: weekday(deliveryDate),
    ...(deliveryWindow ? { deliveryWindow: DELIVERY_WINDOWS[deliveryWindow]?.label ?? deliveryWindow } : {}),
    notes: deliveryFee === 0 ? 'Free standard delivery on orders over $100.' : undefined,
  };
}

function normaliseOrder(clock, input) {
  const errors = [];
  const clean = (s) => String(s ?? '').trim().replace(/\s+/g, ' ');
  const customerName = clean(input.customerName);
  const recipientName = clean(input.recipientName);
  const deliveryAddress = clean(input.deliveryAddress);
  const phone = String(input.customerPhone ?? '').trim();
  const digits = phone.replace(/[^\d]/g, '');
  if (customerName.length < 2 || !/[a-zA-Z]/.test(customerName)) errors.push('customerName must be the sender\'s name');
  if (recipientName.length < 2 || !/[a-zA-Z]/.test(recipientName)) errors.push('recipientName must be the recipient\'s name');
  if (deliveryAddress.length < 10 || !/[a-zA-Z]/.test(deliveryAddress)) errors.push('deliveryAddress must be a full street address');
  if (!/^\+?[\d\s\-().]+$/.test(phone) || digits.length < 7 || digits.length > 15) errors.push('customerPhone must be a valid phone number (7-15 digits)');
  if (input.deliveryWindow && !DELIVERY_WINDOWS[input.deliveryWindow]) errors.push(`deliveryWindow must be one of ${Object.keys(DELIVERY_WINDOWS).join(', ')}`);
  if (errors.length) throw new BusinessError('INVALID_ORDER_DETAILS', `Please correct: ${errors.join('; ')}.`, { errors });
  return {
    customerName, recipientName, deliveryAddress, customerPhone: phone,
    deliveryWindow: input.deliveryWindow || 'afternoon',
    cardMessage: input.cardMessage ? String(input.cardMessage).trim() : null,
  };
}

function signatureOf(order, items, deliveryDate) {
  const itemsSig = mergeItems(items).sort((a, b) => a.flowerId.localeCompare(b.flowerId)).map((i) => `${i.flowerId}x${i.quantity}`).join('|');
  return [order.customerPhone.replace(/[^\d]/g, ''), norm(order.recipientName), norm(order.deliveryAddress), deliveryDate, itemsSig].join('#');
}

/** Validate everything an order needs, without writing. */
export function previewOrder(db, clock, input) {
  const details = normaliseOrder(clock, input);
  const totals = calculateOrderTotal(db, clock, { items: input.items, deliveryDate: input.deliveryDate, deliveryWindow: details.deliveryWindow });
  const signature = signatureOf(details, input.items, input.deliveryDate);
  const dup = db.prepare(`SELECT reference FROM florist_orders WHERE signature = ? AND created_at >= datetime('now', ?)`)
    .get(signature, `-${PRICING.duplicateWindowMinutes} minutes`);
  if (dup) {
    throw new BusinessError('DUPLICATE_ORDER', `An identical order was already placed a few minutes ago (reference ${dup.reference}). It was not placed again.`, { existingReference: dup.reference });
  }
  return { ...details, ...totals, deliveryWindow: DELIVERY_WINDOWS[details.deliveryWindow].label, _signature: signature, _window: details.deliveryWindow };
}

const strip = (o) => Object.fromEntries(Object.entries(o).filter(([k, v]) => !k.startsWith('_') && v !== undefined && v !== null));

export function previewOrderPublic(db, clock, input) {
  return strip(previewOrder(db, clock, input));
}

export function placeOrder(db, clock, input, { idempotencyKey } = {}) {
  return transaction(db, () => {
    const previous = findOperation(db, idempotencyKey);
    if (previous) return { ...previous, alreadyProcessed: true };

    const p = previewOrder(db, clock, input);
    const reserve = db.prepare('UPDATE florist_flowers SET stock = stock - ? WHERE id = ? AND stock >= ?');
    for (const line of p.items) {
      if (reserve.run(line.quantity, line.flowerId, line.quantity).changes !== 1) {
        throw new BusinessError('INSUFFICIENT_STOCK', `${line.name} just sold out. Please choose another flower.`);
      }
    }
    const reference = makeReference('ORD', p.deliveryDate);
    const { lastInsertRowid: orderId } = db.prepare(`INSERT INTO florist_orders (reference, customer_name, customer_phone, recipient_name, delivery_address, delivery_date, delivery_window, card_message, signature, subtotal, discount, delivery_fee, tax, total)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(reference, p.customerName, p.customerPhone, p.recipientName, p.deliveryAddress, p.deliveryDate, p._window, p.cardMessage, p._signature, p.subtotal, p.discount, p.deliveryFee, p.tax, p.total);
    const insertItem = db.prepare('INSERT INTO florist_order_items (order_id, flower_id, quantity, unit_price, discount, line_total) VALUES (?, ?, ?, ?, ?, ?)');
    for (const l of p.items) insertItem.run(orderId, l.flowerId, l.quantity, l.unitPrice, l.discount, l.lineTotal);

    const result = { status: 'confirmed', reference, ...strip(p) };
    recordOperation(db, idempotencyKey, 'florist', 'placeOrder', result);
    return result;
  });
}

export function getOrder(db, reference) {
  const o = db.prepare('SELECT * FROM florist_orders WHERE reference = ?').get(reference);
  if (!o) throw new BusinessError('NOT_FOUND', `No order with reference ${reference}.`);
  const items = db.prepare('SELECT i.flower_id AS flowerId, f.name, i.quantity, i.unit_price AS unitPrice, i.line_total AS lineTotal FROM florist_order_items i JOIN florist_flowers f ON f.id = i.flower_id WHERE order_id = ?').all(o.id);
  return {
    reference: o.reference, status: o.status, recipientName: o.recipient_name, deliveryAddress: o.delivery_address,
    deliveryDate: o.delivery_date, deliveryWindow: o.delivery_window, items, total: o.total, createdAt: o.created_at,
  };
}

export function listOrders(db) {
  return db.prepare('SELECT reference, customer_name AS customerName, recipient_name AS recipientName, delivery_date AS deliveryDate, total, status, created_at AS createdAt FROM florist_orders ORDER BY id DESC').all();
}
