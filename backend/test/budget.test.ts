import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calculateBudget, DAILY_ESTIMATES_INR } from '../src/services/budget.service';
import type { FlightOption, HotelOption } from '../src/types/travel';

const flight: FlightOption = {
  id: 'f1',
  provider: 'test',
  outbound: {
    airline: 'TestAir',
    flightNumbers: ['TA101'],
    departureAirport: 'DEL',
    departureTime: '2027-01-10T06:00',
    arrivalAirport: 'GOI',
    arrivalTime: '2027-01-10T08:40',
    durationMinutes: 160,
    stops: 0,
  },
  inbound: null,
  totalPrice: 9000,
  currency: 'INR',
  travellers: 1,
  priceNote: 'test',
  source: 'live_api',
};

const hotel: HotelOption = {
  id: 'h1',
  provider: 'test',
  name: 'Beach Inn',
  starRating: 3,
  guestRating: 4.2,
  reviewCount: 100,
  address: null,
  latitude: null,
  longitude: null,
  pricePerNight: 2000,
  totalPrice: 8000,
  currency: 'INR',
  nights: 4,
  rooms: 1,
  amenities: [],
  available: true,
  source: 'live_api',
};

test('sums live and estimated items and checks the budget', () => {
  const b = calculateBudget({
    currency: 'INR', travellers: 1, days: 5, nights: 4, travelStyle: 'budget', budgetLimit: 30000, flight, hotel,
  });
  const rates = DAILY_ESTIMATES_INR.budget;
  const daily = (rates.food + rates.localTransport + rates.activities) * 5;
  const subtotal = 9000 + 8000 + daily;
  assert.equal(b.total, subtotal + Math.round(subtotal * 0.05));
  assert.equal(b.withinBudget, b.total <= 30000);
  assert.equal(b.items.find((i) => i.category === 'flights')?.source, 'live_api');
  assert.equal(b.items.find((i) => i.category === 'food')?.source, 'estimate');
  assert.equal(b.hasUnknownItems, false);
});

test('flags over-budget plans with a negative difference', () => {
  const b = calculateBudget({
    currency: 'INR', travellers: 2, days: 5, nights: 4, travelStyle: 'luxury', budgetLimit: 20000, flight, hotel,
  });
  assert.equal(b.withinBudget, false);
  assert.ok(b.difference! < 0);
});

test('missing live data is unknown, never invented', () => {
  const b = calculateBudget({
    currency: 'INR', travellers: 1, days: 3, nights: 2, travelStyle: 'midrange', budgetLimit: null, flight: null, hotel: null,
  });
  const f = b.items.find((i) => i.category === 'flights')!;
  assert.equal(f.amount, null);
  assert.equal(f.source, 'unavailable');
  assert.equal(b.hasUnknownItems, true);
  assert.equal(b.withinBudget, null);
});

test('no estimate table for non-INR currencies', () => {
  const b = calculateBudget({
    currency: 'USD', travellers: 1, days: 3, nights: 2, travelStyle: 'midrange', budgetLimit: 1000, flight: null, hotel: null,
  });
  assert.equal(b.items.find((i) => i.category === 'food')?.amount, null);
});
