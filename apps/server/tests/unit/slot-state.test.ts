import { describe, expect, it } from 'vitest';
import { applyUpdates, missingFields, nextQuestionGroup, redactSlots } from '../../src/state/slot-state.js';
import { clinicDomain } from '../../src/domains/clinic/definition.js';
import { floristDomain } from '../../src/domains/florist/definition.js';

const ctx = { today: '2026-12-11' };

describe('applyUpdates', () => {
  it('normalizes a 10-digit phone to E.164', () => {
    const r = applyUpdates(clinicDomain, {}, { phone: '98765 43210' }, ctx);
    expect(r.errors).toEqual([]);
    expect(r.slots.phone).toBe('+919876543210');
  });

  it('rejects an invalid phone with a reason', () => {
    const r = applyUpdates(clinicDomain, {}, { phone: '123' }, ctx);
    expect(r.errors[0]?.field).toBe('phone');
    expect(r.slots.phone).toBeUndefined();
  });

  it('rejects a past date', () => {
    const r = applyUpdates(clinicDomain, {}, { preferredDate: '2026-12-01' }, ctx);
    expect(r.errors[0]?.message).toMatch(/past/);
  });

  it('rejects unknown fields', () => {
    const r = applyUpdates(clinicDomain, {}, { favouriteColor: 'blue' }, ctx);
    expect(r.errors[0]?.message).toMatch(/Unknown field/);
  });

  it('accepts valid fields and keeps the rest of the update when one is invalid', () => {
    const r = applyUpdates(clinicDomain, {}, { patientName: 'Asha Rao', phone: 'abc' }, ctx);
    expect(r.accepted).toEqual(['patientName']);
    expect(r.errors).toHaveLength(1);
  });

  it('flags availability invalidation only when an existing value changes', () => {
    const first = applyUpdates(clinicDomain, {}, { preferredDate: '2026-12-20' }, ctx);
    expect(first.availabilityInvalidated).toBe(false);
    const second = applyUpdates(clinicDomain, first.slots, { preferredDate: '2026-12-21' }, ctx);
    expect(second.availabilityInvalidated).toBe(true);
    expect(second.slots.preferredDate).toBe('2026-12-21');
  });

  it('does not mutate the input slots', () => {
    const input = { patientName: 'Asha Rao' };
    applyUpdates(clinicDomain, input, { phone: '9876543210' }, ctx);
    expect(input).toEqual({ patientName: 'Asha Rao' });
  });
});

describe('missingFields', () => {
  it('orders required fields by priority', () => {
    const keys = missingFields(clinicDomain, {}).map((f) => f.key);
    expect(keys[0]).toBe('reasonForVisit');
    expect(keys).not.toContain('email');
  });

  it('requires delivery address only for delivery', () => {
    const base = { fulfilment: 'pickup' };
    expect(missingFields(floristDomain, base).map((f) => f.key)).not.toContain('deliveryAddress');
    const delivery = { fulfilment: 'delivery' };
    expect(missingFields(floristDomain, delivery).map((f) => f.key)).toContain('deliveryAddress');
  });

  it('returns empty once everything required is filled', () => {
    const slots = {
      reasonForVisit: 'skin rash', specialty: 'dermatology', preferredDate: '2026-12-20',
      preferredTime: '17:00', patientName: 'Asha Rao', phone: '+919876543210', patientType: 'new',
    };
    expect(missingFields(clinicDomain, slots)).toEqual([]);
  });
});

describe('nextQuestionGroup', () => {
  it('asks grouped fields together', () => {
    const slots = { reasonForVisit: 'rash', specialty: 'dermatology' };
    const group = nextQuestionGroup(missingFields(clinicDomain, slots)).map((f) => f.key);
    expect(group).toEqual(['preferredDate', 'preferredTime']);
  });

  it('returns a single field when it has no group', () => {
    expect(nextQuestionGroup(missingFields(clinicDomain, {})).map((f) => f.key)).toEqual(['reasonForVisit']);
  });
});

describe('redactSlots', () => {
  it('masks sensitive values only', () => {
    const r = redactSlots(clinicDomain, { phone: '+919876543210', patientName: 'Asha Rao' });
    expect(r.phone).toBe('*********3210');
    expect(r.patientName).toBe('Asha Rao');
  });
});
