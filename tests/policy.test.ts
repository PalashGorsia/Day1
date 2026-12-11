import { describe, expect, it } from 'vitest';
import { cancellationPolicy, validateOrder } from '../src/domain/policy.js';
import type { Booking, Finding } from '../src/domain/types.js';
import { envFor, freshCtx, item, order } from './helpers.js';

const codes = (fs: Finding[]) => fs.map((f) => `${f.severity}:${f.code}`);
const find = (fs: Finding[], code: string) => fs.find((f) => f.code === code);

describe('funeral & sympathy', () => {
  const ctx = freshCtx();

  it('accepts a wreath delivered 2h before tomorrow\'s 10:00 service at Greenlawn', () => {
    const o = order({ occasion: 'funeral', items: [item('FUN-WREATH-WHITE')], deliveryDateTime: '2026-12-12T08:00', eventDateTime: '2026-12-12T10:00', locationId: 'LOC-GREENLAWN', address: null });
    expect(codes(validateOrder(o, envFor(ctx, o))).filter((c) => !c.startsWith('info'))).toEqual([]);
  });

  it('blocks delivery less than 2h before the service and suggests the latest time', () => {
    const o = order({ occasion: 'funeral', items: [item('FUN-WREATH-WHITE')], deliveryDateTime: '2026-12-12T09:00', eventDateTime: '2026-12-12T10:00', locationId: 'LOC-GREENLAWN', address: null });
    const f = find(validateOrder(o, envFor(ctx, o)), 'FUNERAL_SETUP_TIME');
    expect(f?.severity).toBe('block');
    expect(f?.suggestions?.[0]).toContain('08:00');
  });

  it('blocks a latex "Happy Birthday" balloon for a funeral', () => {
    const o = order({ occasion: 'funeral', items: [item('FUN-WREATH-WHITE'), item('ADD-BALLOON-LATEX')], deliveryDateTime: '2026-12-12T08:00' });
    expect(codes(validateOrder(o, envFor(ctx, o)))).toContain('block:ITEM_NOT_ALLOWED_FOR_OCCASION');
  });

  it('warns (does not block) on a bright celebratory bouquet for a funeral, with alternatives', () => {
    const o = order({ occasion: 'funeral', items: [item('BDAY-BRIGHT')], deliveryDateTime: '2026-12-12T08:00' });
    const f = find(validateOrder(o, envFor(ctx, o)), 'ITEM_TONE_MISMATCH');
    expect(f?.severity).toBe('warn');
    expect(f?.suggestions?.length).toBeGreaterThan(0);
  });

  it('flags a celebratory card message', () => {
    const o = order({ occasion: 'funeral', items: [item('SYM-VASE-WHITE')], deliveryDateTime: '2026-12-12T12:00', cardMessage: 'Happy birthday in heaven!' });
    expect(codes(validateOrder(o, envFor(ctx, o)))).toContain('warn:CARD_MESSAGE_TONE');
  });

  it('suggests a vase or plant when a funeral order goes to a home', () => {
    const o = order({ occasion: 'funeral', items: [item('FUN-SPRAY-WHITE')], deliveryDateTime: '2026-12-12T12:00', address: '5 Oak Rd' });
    expect(codes(validateOrder(o, envFor(ctx, o)))).toContain('info:FUNERAL_TO_HOME');
  });
});

describe('wedding', () => {
  const ctx = freshCtx();

  it('blocks a wedding only 7 days away and suggests escalation or a simplified package', () => {
    const o = order({ occasion: 'wedding', items: [item('WED-BRIDAL-CLASSIC')], deliveryDateTime: '2026-12-18T10:00', locationId: 'LOC-WILLOW', address: null });
    const f = find(validateOrder(o, envFor(ctx, o)), 'WEDDING_LEAD_TIME');
    expect(f?.severity).toBe('block');
    expect(f?.suggestions?.join(' ')).toMatch(/escalate/i);
  });

  it('blocks a third wedding on a day that already has two', () => {
    const o = order({ occasion: 'wedding', items: [item('WED-BRIDAL-CLASSIC')], deliveryDateTime: '2027-06-19T09:00', locationId: 'LOC-WILLOW', address: null });
    expect(codes(validateOrder(o, envFor(ctx, o)))).toContain('block:WEDDING_CAPACITY');
  });

  it('blocks a funeral wreath at a wedding', () => {
    const o = order({ occasion: 'wedding', items: [item('FUN-WREATH-WHITE')], deliveryDateTime: '2027-05-01T09:00', locationId: 'LOC-WILLOW', address: null });
    expect(codes(validateOrder(o, envFor(ctx, o)))).toContain('block:ITEM_NOT_ALLOWED_FOR_OCCASION');
  });

  it('blocks peonies in December and offers in-season substitutes', () => {
    const o = order({ occasion: 'birthday', items: [item('PEONY-LUX')], deliveryDateTime: '2026-12-15T12:00' });
    const f = find(validateOrder(o, envFor(ctx, o)), 'OUT_OF_SEASON');
    expect(f?.severity).toBe('block');
    expect(f?.suggestions?.join(' ')).toMatch(/Ranunculus|Garden rose|Rose/);
  });
});

describe('recipient safety & hospitals', () => {
  it('blocks lilies for a customer with a cat and only suggests lily-free alternatives', () => {
    const ctx = freshCtx(undefined, '555-0101'); // Priya, has a cat
    const o = order({ occasion: 'sympathy', items: [item('SYM-LILY-VASE')], deliveryDateTime: '2026-12-12T12:00' });
    const f = find(validateOrder(o, envFor(ctx, o)), 'PET_TOXIC');
    expect(f?.severity).toBe('block');
    expect(f?.message).toMatch(/lily/i);
    expect(f?.suggestions?.join(' ')).not.toMatch(/lily vase|stargazer|standing spray/i);
  });

  it('warns about heavy pollen for a customer with a pollen allergy', () => {
    const ctx = freshCtx(undefined, '555-0102'); // Daniel
    const o = order({ occasion: 'birthday', items: [item('GW-STARGAZER')], deliveryDateTime: '2026-12-12T12:00' });
    expect(codes(validateOrder(o, envFor(ctx, o)))).toContain('warn:POLLEN_ALLERGY');
  });

  it('blocks fresh flowers to the ICU, latex balloons, and warns on strong scent', () => {
    const ctx = freshCtx();
    const icu = order({ occasion: 'get_well', items: [item('GW-CHEER')], deliveryDateTime: '2026-12-12T12:00', locationId: 'LOC-MERCY', address: null, ward: 'ICU' });
    expect(codes(validateOrder(icu, envFor(ctx, icu)))).toContain('block:HOSPITAL_WARD_NO_FLOWERS');

    const ward = order({ occasion: 'get_well', items: [item('GW-STARGAZER'), item('ADD-BALLOON-LATEX')], deliveryDateTime: '2026-12-12T12:00', locationId: 'LOC-MERCY', address: null, ward: 'Ward 4B' });
    const c = codes(validateOrder(ward, envFor(ctx, ward)));
    expect(c).toContain('warn:HOSPITAL_STRONG_SCENT');
    expect(c).toContain('block:HOSPITAL_NO_LATEX');
  });

  it('asks for the ward when none is given', () => {
    const ctx = freshCtx();
    const o = order({ occasion: 'get_well', items: [item('GW-CHEER')], deliveryDateTime: '2026-12-12T12:00', locationId: 'LOC-MERCY', address: null });
    expect(codes(validateOrder(o, envFor(ctx, o)))).toContain('info:ASK_WARD');
  });
});

describe('timing, capacity and tone', () => {
  it('rejects past dates', () => {
    const ctx = freshCtx();
    const o = order({ occasion: 'birthday', items: [item('BDAY-PINK')], deliveryDateTime: '2026-12-10T12:00' });
    expect(codes(validateOrder(o, envFor(ctx, o)))).toContain('block:PAST_DATE');
  });

  it('enforces the same-day cutoff for celebrations', () => {
    const ctx = freshCtx('2026-12-11T15:00');
    const o = order({ occasion: 'birthday', items: [item('BDAY-PINK')], deliveryDateTime: '2026-12-11T19:00' });
    expect(codes(validateOrder(o, envFor(ctx, o)))).toContain('block:SAME_DAY_CUTOFF');
  });

  it('respects location delivery hours', () => {
    const ctx = freshCtx();
    const o = order({ occasion: 'funeral', items: [item('FUN-WREATH-WHITE')], deliveryDateTime: '2026-12-12T19:00', locationId: 'LOC-RIVERSIDE', address: null });
    expect(codes(validateOrder(o, envFor(ctx, o)))).toContain('block:LOCATION_CLOSED');
  });

  it('needs 48h for corporate orders', () => {
    const ctx = freshCtx();
    const o = order({ occasion: 'corporate', items: [item('CORP-LOBBY')], deliveryDateTime: '2026-12-12T09:00', locationId: 'LOC-NORTHWIND', address: null });
    expect(codes(validateOrder(o, envFor(ctx, o)))).toContain('block:CORPORATE_LEAD_TIME');
  });

  it('a full delivery window blocks a birthday but only warns for a funeral (always prioritised)', () => {
    const ctx = freshCtx();
    const b = order({ occasion: 'birthday', items: [item('BDAY-PINK')], deliveryDateTime: '2026-12-14T10:00' });
    expect(codes(validateOrder(b, envFor(ctx, b, { deliveriesInSlot: 6 })))).toContain('block:DELIVERY_SLOT_FULL');
    const f = order({ occasion: 'funeral', items: [item('FUN-WREATH-WHITE')], deliveryDateTime: '2026-12-14T10:00' });
    expect(codes(validateOrder(f, envFor(ctx, f, { deliveriesInSlot: 6 })))).toContain('warn:DELIVERY_SLOT_FULL');
  });

  it('warns about "wrong message" flowers for romance', () => {
    const ctx = freshCtx();
    const o = order({ occasion: 'anniversary', items: [item('BDAY-YELLOW-CARN')], deliveryDateTime: '2026-12-14T10:00' });
    expect(codes(validateOrder(o, envFor(ctx, o)))).toContain('warn:ITEM_TONE_MISMATCH');
  });

  it('rejects unknown catalog ids', () => {
    const ctx = freshCtx();
    const o = order({ occasion: 'birthday', items: [item('MADE-UP')], deliveryDateTime: '2026-12-14T10:00' });
    expect(codes(validateOrder(o, envFor(ctx, o)))).toContain('block:UNKNOWN_ITEM');
  });
});

describe('cancellation policy', () => {
  const booking = (occasion: string, delivery: string, event: string | null, dueNowCents = 30_000): Booking => ({
    id: 'BK-1', customerId: 'C', occasion, status: occasion === 'wedding' ? 'deposit_paid' : 'confirmed', totalCents: 100_000, dueNowCents, createdAt: '',
    order: order({ occasion: occasion as any, items: [item('WED-BOUT')], deliveryDateTime: delivery, eventDateTime: event }),
  });
  const now = new Date('2026-12-11T09:00');

  it('wedding within 30 days: allowed, deposit kept', () => {
    const d = cancellationPolicy(booking('wedding', '2026-12-21T09:00', '2026-12-21T15:00'), now);
    expect(d).toMatchObject({ allowed: true, refundCents: 0 });
    expect(d.reason).toMatch(/non-refundable/);
  });

  it('wedding more than 30 days out: deposit refunded', () => {
    expect(cancellationPolicy(booking('wedding', '2027-03-01T09:00', '2027-03-01T15:00'), now)).toMatchObject({ allowed: true, refundCents: 30_000 });
  });

  it('funeral: full refund until 2h before dispatch, then not cancellable', () => {
    expect(cancellationPolicy(booking('funeral', '2026-12-11T15:00', null), now)).toMatchObject({ allowed: true, refundCents: 30_000 });
    expect(cancellationPolicy(booking('funeral', '2026-12-11T10:30', null), now).allowed).toBe(false);
  });

  it('cancelled or dispatched bookings cannot be cancelled', () => {
    expect(cancellationPolicy({ ...booking('birthday', '2026-12-20T10:00', null), status: 'dispatched' }, now).allowed).toBe(false);
  });
});
