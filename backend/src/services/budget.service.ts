/**
 * Deterministic budget calculator (pure function → easy to unit test).
 *
 * Why not let the LLM do the maths? LLMs are unreliable at arithmetic and
 * may "round" prices. The LLM decides WHICH flight/hotel to price; this code
 * does the sums. Flights/hotels come from live API results; daily costs are
 * clearly-labelled heuristic ESTIMATES.
 */
import type { BudgetBreakdown, BudgetLineItem, FlightOption, HotelOption, TravelStyle } from '../types/travel';

/** Per-person, per-day heuristic estimates in INR. Tune these for your market. */
export const DAILY_ESTIMATES_INR: Record<TravelStyle, { food: number; localTransport: number; activities: number }> = {
  budget: { food: 900, localTransport: 500, activities: 600 },
  midrange: { food: 1800, localTransport: 1000, activities: 1200 },
  luxury: { food: 4000, localTransport: 2500, activities: 3000 },
};

export const MISC_BUFFER_RATE = 0.05;

export interface BudgetInput {
  currency: string;
  travellers: number;
  days: number;
  nights: number;
  travelStyle: TravelStyle;
  budgetLimit: number | null;
  flight: FlightOption | null;
  flightNote?: string;
  hotel: HotelOption | null;
  hotelNote?: string;
  /** Optional per-person/day overrides chosen by the agent (still estimates). */
  overrides?: { foodPerPersonPerDay?: number | null; localTransportPerDay?: number | null; activitiesPerPersonPerDay?: number | null };
}

const round = (n: number) => Math.round(n);

export function calculateBudget(input: BudgetInput): BudgetBreakdown {
  const { currency, travellers, days, nights, travelStyle } = input;
  const items: BudgetLineItem[] = [];
  const assumptions: string[] = [];

  // 1. Flights — live API only
  if (input.flight) {
    items.push({
      category: 'flights',
      amount: round(input.flight.totalPrice),
      source: 'live_api',
      note: `${input.flight.outbound.airline} ${input.flight.outbound.flightNumbers.join('/')} — ${input.flight.priceNote}`,
    });
  } else {
    items.push({ category: 'flights', amount: null, source: 'unavailable', note: input.flightNote ?? 'No live flight price selected' });
  }

  // 2. Hotel — live API only
  if (input.hotel && input.hotel.totalPrice !== null) {
    items.push({
      category: 'hotel',
      amount: round(input.hotel.totalPrice),
      source: 'live_api',
      note: `${input.hotel.name} — ${input.hotel.nights} night(s), ${input.hotel.rooms} room(s)`,
    });
  } else {
    items.push({ category: 'hotel', amount: null, source: 'unavailable', note: input.hotelNote ?? 'No live hotel price selected' });
  }

  // 3-5. Daily costs — heuristic estimates
  const table = currency === 'INR' ? DAILY_ESTIMATES_INR[travelStyle] : null;
  const ov = input.overrides ?? {};
  const daily = (
    category: BudgetLineItem['category'],
    override: number | null | undefined,
    tableValue: number | undefined,
    multiplier: number,
    label: string,
  ) => {
    const rate = override ?? tableValue;
    if (rate === undefined) {
      items.push({ category, amount: null, source: 'unavailable', note: `No ${label} estimate table for ${currency}` });
      return;
    }
    items.push({
      category,
      amount: round(rate * multiplier),
      source: 'estimate',
      note: `${override ? 'Agent-adjusted' : `Heuristic (${travelStyle})`} estimate: ${currency} ${rate}/${label}`,
    });
  };
  daily('food', ov.foodPerPersonPerDay, table?.food, travellers * days, 'person/day');
  // Local transport (cabs/scooters) is shared, so scale sub-linearly with group size.
  daily('local_transport', ov.localTransportPerDay, table?.localTransport, days * Math.max(1, Math.ceil(travellers / 2)), 'day per 2 people');
  daily('activities', ov.activitiesPerPersonPerDay, table?.activities, travellers * days, 'person/day');

  const subtotal = items.reduce((s, i) => s + (i.amount ?? 0), 0);
  items.push({
    category: 'miscellaneous',
    amount: round(subtotal * MISC_BUFFER_RATE),
    source: 'estimate',
    note: `${MISC_BUFFER_RATE * 100}% buffer for tips, snacks, entry fees and surprises`,
  });

  const total = items.reduce((s, i) => s + (i.amount ?? 0), 0);
  const hasUnknownItems = items.some((i) => i.amount === null);
  if (hasUnknownItems) assumptions.push('Some items are unknown (no live data), so the total is a LOWER BOUND.');
  assumptions.push('Food, local transport, activities and miscellaneous are estimates, not quotes.');
  assumptions.push('Prices may change until booked. No booking or payment has been made.');

  const limit = input.budgetLimit;
  return {
    currency,
    items,
    total,
    hasUnknownItems,
    budgetLimit: limit,
    withinBudget: limit === null ? null : total <= limit,
    difference: limit === null ? null : limit - total,
    perPerson: round(total / Math.max(1, travellers)),
    travellers,
    days,
    nights,
    travelStyle,
    selectedFlightId: input.flight?.id ?? null,
    selectedHotelId: input.hotel?.id ?? null,
    assumptions,
    calculatedAt: new Date().toISOString(),
  };
}
