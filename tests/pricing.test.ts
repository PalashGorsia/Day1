import { describe, expect, it } from 'vitest';
import { quote, RUSH_FEE_CENTS, WEDDING_SETUP_CENTS } from '../src/domain/pricing.js';
import { freshCtx, item, order } from './helpers.js';

const ctx = freshCtx();
const arr = ctx.repo.arrangements();
const now = ctx.now();

describe('pricing', () => {
  it('funeral within 24h: no rush fee, paid in full, 8% tax', () => {
    const q = quote(order({ occasion: 'funeral', items: [item('FUN-WREATH-WHITE')], deliveryDateTime: '2026-12-12T08:00' }), arr, null, now);
    expect(q.lines.map((l) => l.label).join('|')).not.toMatch(/Rush/);
    expect(q.notes.join(' ')).toMatch(/never charge rush/);
    expect(q.subtotalCents).toBe(24_500 + 1_500);
    expect(q.taxCents).toBe(2_080);
    expect(q.dueNowCents).toBe(q.totalCents);
  });

  it('birthday within 24h has a rush fee', () => {
    const q = quote(order({ occasion: 'birthday', items: [item('BDAY-PINK')], deliveryDateTime: '2026-12-11T13:00' }), arr, null, now);
    expect(q.lines.find((l) => /Rush/.test(l.label))?.cents).toBe(RUSH_FEE_CENTS);
  });

  it('wedding at a venue: setup fee and a 30% deposit', () => {
    const o = order({ occasion: 'wedding', items: [item('WED-BRIDAL-BLUSH'), item('WED-CENTER-LOW', 12)], deliveryDateTime: '2027-05-15T09:00', locationId: 'LOC-WILLOW' });
    const q = quote(o, arr, ctx.repo.location('LOC-WILLOW'), now);
    expect(q.lines.find((l) => /setup/.test(l.label))?.cents).toBe(WEDDING_SETUP_CENTS);
    expect(q.subtotalCents).toBe(27_500 + 12 * 8_500 + WEDDING_SETUP_CENTS);
    expect(q.dueNowCents).toBe(Math.round(q.totalCents * 0.3));
  });

  it('corporate weekly standing order: 10% off, invoiced', () => {
    const q = quote(order({ occasion: 'corporate', items: [item('CORP-LOBBY', 2)], deliveryDateTime: '2026-12-16T08:00', recurringWeekly: true }), arr, null, now);
    expect(q.lines.find((l) => /discount/.test(l.label))?.cents).toBe(-4_500);
    expect(q.dueNowCents).toBe(0);
  });

  it('throws on unknown items', () => {
    expect(() => quote(order({ occasion: 'birthday', items: [item('NOPE')], deliveryDateTime: '2026-12-14T10:00' }), arr, null, now)).toThrow(/Unknown arrangement/);
  });
});
