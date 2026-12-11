/**
 * Mirrors backend/src/types/travel.ts (API contract). Keep the two in sync.
 */
export type DataSource = 'live_api' | 'estimate' | 'user_provided' | 'unavailable';
export type ToolStatus = 'ok' | 'no_results' | 'unavailable' | 'error';
export type PlanStatus = 'idle' | 'needs_clarification' | 'planning' | 'complete' | 'answered' | 'over_budget';

export interface ToolResult<T> {
  status: ToolStatus;
  source: DataSource;
  provider: string;
  message?: string;
  fetchedAt: string;
  data?: T;
}

export interface TripRequirements {
  origin?: string | null;
  destination?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  durationDays?: number | null;
  travellers?: number | null;
  budget?: number | null;
  currency?: string | null;
  travelStyle?: string | null;
  interests?: string[] | null;
  hotelPreferences?: string | null;
}

export interface FlightLeg {
  airline: string;
  flightNumbers: string[];
  departureAirport: string;
  departureTime: string;
  arrivalAirport: string;
  arrivalTime: string;
  durationMinutes: number | null;
  stops: number;
}

export interface FlightOption {
  id: string;
  provider: string;
  outbound: FlightLeg;
  inbound: FlightLeg | null;
  totalPrice: number;
  currency: string;
  travellers: number;
  priceNote: string;
  bookingUrl?: string;
}

export interface HotelOption {
  id: string;
  provider: string;
  name: string;
  starRating: number | null;
  guestRating: number | null;
  reviewCount: number | null;
  pricePerNight: number | null;
  totalPrice: number | null;
  currency: string;
  nights: number;
  rooms: number;
  amenities: string[];
  bookingUrl?: string;
}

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
}

export interface WeatherReport {
  city: string;
  country: string | null;
  days: { date: string; tempMinC: number; tempMaxC: number; description: string; precipitationChance: number | null }[];
  datesWithoutForecast: string[];
  coverageNote: string;
}

export interface BudgetLineItem {
  category: string;
  amount: number | null;
  source: DataSource;
  note: string;
}

export interface BudgetBreakdown {
  currency: string;
  items: BudgetLineItem[];
  total: number;
  hasUnknownItems: boolean;
  budgetLimit: number | null;
  withinBudget: boolean | null;
  difference: number | null;
  perPerson: number;
  travellers: number;
  days: number;
  nights: number;
  selectedFlightId: string | null;
  selectedHotelId: string | null;
  assumptions: string[];
}

export interface ItineraryActivity {
  time: string;
  title: string;
  description: string;
  type: string;
  placeName: string | null;
  estimatedCost: number | null;
  costSource: 'live_api' | 'estimate' | 'unknown';
}

export interface Itinerary {
  title: string;
  summary: string;
  destination: string;
  startDate: string | null;
  endDate: string | null;
  travellers: number;
  recommendedFlightId: string | null;
  recommendedHotelId: string | null;
  days: { day: number; date: string | null; theme: string; weatherNote: string | null; activities: ItineraryActivity[] }[];
  tips: string[];
  dataDisclaimer: string;
}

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

export type AgentEvent =
  | { type: 'step'; node: string; message: string }
  | { type: 'tool_call'; tool: string; args: Record<string, unknown> }
  | { type: 'tool_result'; tool: string; status: string; message: string }
  | { type: 'decision'; message: string }
  | { type: 'final'; snapshot: PlanSnapshot }
  | { type: 'error'; message: string };

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface Conversation {
  id: string;
  title: string;
  updated_at: string;
}

export interface TripSummary {
  id: string;
  title: string;
  origin: string | null;
  destination: string;
  start_date: string | null;
  end_date: string | null;
  travellers: number | null;
  budget_limit: string | null;
  estimated_total: string | null;
  currency: string;
  status: string;
  created_at: string;
}

export interface Trip extends TripSummary {
  plan: PlanSnapshot;
}

export interface User {
  id: string;
  email: string;
  name: string;
}
