import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDays, findMissingFields, mergeRequirements, type Extraction } from '../src/agents/requirements';

const empty: Extraction['requirements'] = {
  origin: null, originIata: null, destination: null, destinationIata: null, startDate: null, endDate: null,
  durationDays: null, travellers: null, budget: null, currency: null, travelStyle: null, interests: null,
  hotelPreferences: null, foodPreferences: null, notes: null,
};
const opts = { reset: false, defaultCurrency: 'INR' };

test('initial request without a date asks for the date', () => {
  const { requirements, assumptions } = mergeRequirements({}, {
    ...empty, origin: 'Delhi', destination: 'Goa', durationDays: 5, budget: 30000, currency: 'INR',
  }, opts);
  assert.equal(requirements.travellers, 1);
  assert.ok(assumptions.length > 0);
  assert.deepEqual(findMissingFields(requirements, '2026-12-11'), ['departure date']);
});

test('follow-up with a start date derives the end date', () => {
  const prev = { origin: 'Delhi', destination: 'Goa', durationDays: 5, budget: 30000, travellers: 1, currency: 'INR' };
  const { requirements } = mergeRequirements(prev, { ...empty, startDate: '2027-01-10' }, opts);
  assert.equal(requirements.endDate, '2027-01-14');
  assert.deepEqual(findMissingFields(requirements, '2026-12-11'), []);
});

test('changing duration recomputes the end date', () => {
  const prev = { startDate: '2027-01-10', endDate: '2027-01-14', durationDays: 5 };
  const { requirements } = mergeRequirements(prev, { ...empty, durationDays: 7 }, opts);
  assert.equal(requirements.endDate, '2027-01-16');
});

test('explicit end date wins and recomputes duration', () => {
  const { requirements } = mergeRequirements({}, { ...empty, startDate: '2027-01-10', endDate: '2027-01-12' }, opts);
  assert.equal(requirements.durationDays, 3);
});

test('past dates and bad IATA codes are rejected', () => {
  const { requirements } = mergeRequirements({}, { ...empty, startDate: '2020-01-01', originIata: 'Delhi' }, opts);
  assert.equal(requirements.originIata, null);
  assert.ok(findMissingFields(requirements, '2026-12-11').includes('a departure date in the future'));
});

test('reset clears the previous trip', () => {
  const { requirements } = mergeRequirements({ destination: 'Goa', budget: 30000 }, { ...empty, destination: 'Manali' }, { ...opts, reset: true });
  assert.equal(requirements.budget, undefined);
  assert.equal(requirements.destination, 'Manali');
});

test('addDays crosses month boundaries', () => {
  assert.equal(addDays('2027-01-30', 3), '2027-02-02');
});
