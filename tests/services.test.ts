import { describe, expect, it } from 'vitest';
import { book, cancel, checkAvailability, modify, ownedBooking, previewOrder, searchCatalog } from '../src/services/orders.js';
import { freshCtx, item, order } from './helpers.js';

const funeral = () =>
  order({ occasion: 'funeral', items: [item('FUN-WREATH-WHITE')], deliveryDateTime: '2026-12-12T08:00', eventDateTime: '2026-12-12T10:00', locationId: 'LOC-GREENLAWN', address: null, recipientName: 'Family of Rose Miller' });

describe('booking service', () => {
  it('refuses to book before the customer is identified', () => {
    const r = book(freshCtx(), funeral(), []);
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/identify the customer/i);
  });

  it('books a valid funeral order, paid in full, and persists it', () => {
    const ctx = freshCtx(undefined, '555-0103');
    const r = book(ctx, funeral(), []);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.status).toBe('confirmed');
    expect(r.value.dueNowCents).toBe(r.value.totalCents);
    expect(ctx.repo.booking(r.value.id)?.order.locationId).toBe('LOC-GREENLAWN');
  });

  it('refuses blocked orders even when the model claims the warnings were acknowledged', () => {
    const ctx = freshCtx(undefined, '555-0101'); // cat
    const r = book(ctx, order({ occasion: 'sympathy', items: [item('SYM-LILY-VASE')], deliveryDateTime: '2026-12-12T12:00' }), ['PET_TOXIC']);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.findings?.map((f) => f.code)).toContain('PET_TOXIC');
  });

  it('requires warnings to be acknowledged', () => {
    const ctx = freshCtx(undefined, '555-0103');
    const o = order({ occasion: 'funeral', items: [item('BDAY-BRIGHT')], deliveryDateTime: '2026-12-12T08:00' });
    const first = book(ctx, o, []);
    expect(first.ok).toBe(false);
    expect(first.message).toMatch(/ITEM_TONE_MISMATCH/);
    expect(book(ctx, o, ['ITEM_TONE_MISMATCH']).ok).toBe(true);
  });

  it('wedding: deposit status, and the 2-per-day capacity counts new bookings', () => {
    const ctx = freshCtx(undefined, '555-0103');
    const w = (time: string) => order({ occasion: 'wedding', items: [item('WED-BRIDAL-CLASSIC')], deliveryDateTime: `2027-05-15T${time}`, locationId: 'LOC-WILLOW', address: null });
    const a = book(ctx, w('09:00'), []);
    expect(a.ok && a.value.status).toBe('deposit_paid');
    expect(book(ctx, w('10:00'), []).ok).toBe(true);
    const third = book(ctx, w('11:00'), []);
    expect(third.ok).toBe(false);
    expect(third.message).toMatch(/policy/);
  });

  it("does not reveal another customer's booking", () => {
    const ctx = freshCtx(undefined, '555-0101');
    const r = ownedBooking(ctx, 'BK-SEED-W1'); // belongs to Emma
    expect(r.ok).toBe(false);
  });

  it('modifies a booking, re-validating and re-pricing it', () => {
    const ctx = freshCtx(undefined, '555-0103');
    const b = book(ctx, funeral(), []);
    if (!b.ok) throw new Error(b.message);
    const bigger = { ...funeral(), items: [item('FUN-WREATH-WHITE'), item('FUN-SPRAY-WHITE')] };
    const m = modify(ctx, b.value.id, bigger, []);
    expect(m.ok).toBe(true);
    expect(ctx.repo.booking(b.value.id)!.totalCents).toBeGreaterThan(b.value.totalCents);
    const tooLate = { ...funeral(), deliveryDateTime: '2026-12-12T09:30' };
    expect(modify(ctx, b.value.id, tooLate, []).ok).toBe(false);
    expect(modify(ctx, b.value.id, { ...funeral(), occasion: 'birthday' }, []).ok).toBe(false);
  });

  it('cancels a wedding within 30 days with the deposit kept', () => {
    const ctx = freshCtx('2027-05-01T09:00', '555-0103');
    const r = cancel(ctx, 'BK-SEED-W1'); // 19 June 2027, 49 days away -> refund
    expect(r.ok && r.value.refundCents).toBe(12_636);
    const late = freshCtx('2027-06-05T09:00', '555-0103');
    const r2 = cancel(late, 'BK-SEED-W2');
    expect(r2.ok && r2.value.refundCents).toBe(0);
    expect(late.repo.booking('BK-SEED-W2')!.status).toBe('cancelled');
  });

  it('preview shows the quote and warnings the customer is approving', () => {
    const ctx = freshCtx(undefined, '555-0103');
    const p = previewOrder(ctx, funeral());
    expect(p.text).toMatch(/Greenlawn Funeral Home/);
    expect(p.text).toMatch(/TOTAL/);
    expect(p.text).toMatch(/Paid in full/);
  });
});

describe('catalog & availability', () => {
  it('funeral search excludes balloons and birthday items, and flags family-only pieces', () => {
    const r = searchCatalog(freshCtx(), { occasion: 'funeral', maxPriceDollars: null, colors: null, category: null, deliveryDate: null });
    const ids = r.map((x) => x.id);
    expect(ids).not.toContain('ADD-BALLOON-LATEX');
    expect(ids).not.toContain('BDAY-PINK');
    expect(r.find((x) => x.id === 'FUN-CASKET-ROSE')?.notes.join(' ')).toMatch(/family/);
  });

  it('marks lilies NOT SAFE for a customer with a cat and sorts them last', () => {
    const r = searchCatalog(freshCtx(undefined, '555-0101'), { occasion: 'sympathy', maxPriceDollars: null, colors: ['white'], category: 'arrangement', deliveryDate: '2026-12-12' });
    const lily = r.find((x) => x.id === 'SYM-LILY-VASE')!;
    expect(lily.notes.join(' ')).toMatch(/NOT SAFE/);
    expect(r.indexOf(lily)).toBeGreaterThan(r.findIndex((x) => x.id === 'SYM-VASE-WHITE'));
  });

  it('availability suggests in-season substitutes for peonies in December', () => {
    const rep = checkAvailability(freshCtx(), [item('PEONY-LUX')], '2026-12-20T10:00');
    expect(rep.items[0].available).toBe(false);
    expect(rep.items[0].substitutes.length).toBeGreaterThan(0);
  });
});
