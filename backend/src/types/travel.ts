/**
 * Domain types shared by tools, agent state, controllers and the frontend.
 *
 * KEY RULE: every piece of price/weather data carries a `source`, so the UI
 * (and the LLM) can always tell LIVE API results from ESTIMATES.
 */
import { z } from 'zod';

/** Where a number came from. */
export type DataSource = 'live_api' | 'estimate' | 'user_provided' | 'unavailable';

export type TravelStyle = 'budget' | 'midrange' | 'luxury';

/* ------------------------------------------------------------------ */
/* Trip requirements (extracted from natural language by the LLM)      */
/* ------------------------------------------------------------------ */

export interface TripRequirements {
  origin?: string | null;
  originIata?: string | null;
  destination?: string | null;
  destinationIata?: string | null;
  startDate?: string | null; // YYYY-MM-DD
  endDate?: string | null; // YYYY-MM-DD (return date)
  durationDays?: number | null;
  travellers?: number | null;
  budget?: number | null; // total trip budget
  currency?: string | null;
  travelStyle?: TravelStyle | null;
  interests?: string[] | null;
  hotelPreferences?: string | null;
  foodPreferences?: string | null;
  notes?: string | null;
}

/* ------------------------------------------------------------------ */
/* Tool result envelope                                                */
/* ------------------------------------------------------------------ */

export type ToolStatus = 'ok' | 'no_results' | 'unavailable' | 'error';

/**
 * Every tool returns this envelope (serialised to JSON for the LLM).
 * `unavailable` = provider not configured / data impossible (e.g. forecast too far ahead).
 * The agent is instructed to NEVER substitute invented data for these.
 */
export interface ToolResult<T> {
  status: ToolStatus;
  source: DataSource;
  provider: string;
  message?: string;
  fetchedAt: string;
  data?: T;
}

/* ------------------------------------------------------------------ */
/* Flights                                                             */
/* ------------------------------------------------------------------ */

export interface FlightLeg {
  airline: string;
  flightNumbers: string[];
  departureAirport: string;
  departureTime: string; // ISO local time
  arrivalAirport: string;
  arrivalTime: string;
  durationMinutes: number | null;
  stops: number;
}

export interface FlightOption {
  id: string;
  provider: string;
  outbound: FlightLeg;
  inbound: FlightLeg | null; // null when the provider only details the outbound leg
  totalPrice: number; // for ALL travellers, round trip if returnDate was searched
  currency: string;
  travellers: number;
  priceNote: string;
  bookingUrl?: string;
  source: 'live_api';
}

/* ------------------------------------------------------------------ */
/* Hotels                                                              */
/* ------------------------------------------------------------------ */

export interface HotelOption {
  id: string;
  provider: string;
  name: string;
  starRating: number | null;
  guestRating: number | null; // e.g. 4.3 / 5
  reviewCount: number | null;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  pricePerNight: number | null;
  totalPrice: number | null; // whole stay, all rooms
  currency: string;
  nights: number;
  rooms: number;
  amenities: string[];
  available: boolean;
  bookingUrl?: string;
  source: 'live_api';
}

/* ------------------------------------------------------------------ */
/* Places                                                              */
/* ------------------------------------------------------------------ */

export interface PlaceResult {
  id: string;
  name: string;
  category: string;
  address: string | null;
  rating: number | null;
  userRatingCount: number | null;
  priceLevel: string | null;
  summary: string | null;
  mapsUrl: string | null;
  latitude: number | null;
  longitude: number | null;
  source: 'live_api';
}

/* ------------------------------------------------------------------ */
/* Weather                                                             */
/* ------------------------------------------------------------------ */

export interface WeatherDay {
  date: string;
  tempMinC: number;
  tempMaxC: number;
  description: string;
  precipitationChance: number | null; // 0..1
}

export interface WeatherReport {
  city: string;
  country: string | null;
  days: WeatherDay[];
  /** Dates in the requested range for which no forecast exists (too far ahead). */
  datesWithoutForecast: string[];
  coverageNote: string;
}

/* ------------------------------------------------------------------ */
/* Budget                                                              */
/* ------------------------------------------------------------------ */

export type BudgetCategory = 'flights' | 'hotel' | 'food' | 'local_transport' | 'activities' | 'miscellaneous';

export interface BudgetLineItem {
  category: BudgetCategory;
  amount: number | null; // null = unknown (e.g. flight provider unavailable)
  source: DataSource;
  note: string;
}

export interface BudgetBreakdown {
  currency: string;
  items: BudgetLineItem[];
  total: number; // sum of known amounts
  hasUnknownItems: boolean;
  budgetLimit: number | null;
  withinBudget: boolean | null; // null if no budget given
  difference: number | null; // budgetLimit - total (negative => over budget)
  perPerson: number;
  travellers: number;
  days: number;
  nights: number;
  travelStyle: TravelStyle;
  selectedFlightId: string | null;
  selectedHotelId: string | null;
  assumptions: string[];
  calculatedAt: string;
}

/* ------------------------------------------------------------------ */
/* Itinerary (generated with LLM structured output)                    */
/* ------------------------------------------------------------------ */

export const ItineraryActivitySchema = z.object({
  time: z.string().describe('Approximate local time or slot, e.g. "09:00" or "Evening"'),
  title: z.string(),
  description: z.string(),
  type: z.enum(['transport', 'sightseeing', 'activity', 'meal', 'rest', 'checkin', 'checkout', 'other']),
  placeName: z.string().nullable().describe('Exact name of a place returned by searchPlaces, or null'),
  estimatedCost: z.number().nullable().describe('Estimated cost in trip currency for the whole group, or null'),
  costSource: z.enum(['live_api', 'estimate', 'unknown']),
});

export const ItineraryDaySchema = z.object({
  day: z.number().int(),
  date: z.string().nullable().describe('YYYY-MM-DD'),
  theme: z.string(),
  weatherNote: z.string().nullable().describe('Only from getWeather results; null if no forecast'),
  activities: z.array(ItineraryActivitySchema),
});

export const ItinerarySchema = z.object({
  title: z.string(),
  summary: z.string(),
  destination: z.string(),
  startDate: z.string().nullable(),
  endDate: z.string().nullable(),
  travellers: z.number().int(),
  recommendedFlightId: z.string().nullable(),
  recommendedHotelId: z.string().nullable(),
  days: z.array(ItineraryDaySchema),
  tips: z.array(z.string()),
  dataDisclaimer: z.string().describe('Which parts are live API data vs estimates'),
});

export type Itinerary = z.infer<typeof ItinerarySchema>;

/* ------------------------------------------------------------------ */
/* API-facing snapshot of a conversation's plan                        */
/* ------------------------------------------------------------------ */

export type PlanStatus = 'idle' | 'needs_clarification' | 'planning' | 'complete' | 'answered' | 'over_budget';

export interface PlanSnapshot {
  conversationId: string;
  status: PlanStatus;
  reply: string;
  clarificationQuestion: string | null;
  requirements: TripRequirements;
  missingFields: string[];
  assumptions: string[];
  flights: ToolResult<FlightOption[]> | null;
  hotels: ToolResult<HotelOption[]> | null;
  places: Record<string, ToolResult<PlaceResult[]>>;
  weather: ToolResult<WeatherReport> | null;
  budget: BudgetBreakdown | null;
  itinerary: Itinerary | null;
}
