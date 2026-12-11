/**
 * Flight search service with pluggable providers.
 *
 * Strategy pattern: `searchFlights()` picks the provider from FLIGHT_PROVIDER
 * and normalises its response into FlightOption[]. Prices are ALWAYS what the
 * provider returned — nothing here invents or adjusts a price.
 */
import { env } from '../config/env';
import type { FlightLeg, FlightOption, ToolResult } from '../types/travel';
import { amadeusGet, isAmadeusConfigured } from './amadeus.client';
import { isSerpApiConfigured, serpApiSearch } from './serpapi.client';
import { logger } from '../utils/logger';

export interface FlightSearchParams {
  originIata: string;
  destinationIata: string;
  departureDate: string;
  returnDate?: string | null;
  adults: number;
  currency: string;
  maxPrice?: number | null;
  nonStopOnly?: boolean;
  sortBy?: 'price' | 'duration';
  maxResults?: number;
}

const now = () => new Date().toISOString();

/** "PT2H35M" -> 155 */
export function isoDurationToMinutes(iso: string | undefined): number | null {
  if (!iso) return null;
  const m = /PT(?:(\d+)H)?(?:(\d+)M)?/.exec(iso);
  if (!m) return null;
  return Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0);
}

export async function searchFlights(p: FlightSearchParams): Promise<ToolResult<FlightOption[]>> {
  const provider = env.FLIGHT_PROVIDER;
  const base = { source: 'live_api' as const, provider, fetchedAt: now() };

  if (provider === 'amadeus' && !isAmadeusConfigured()) {
    return { ...base, source: 'unavailable', status: 'unavailable', message: 'Amadeus credentials are not configured. No flight data available.' };
  }
  if (provider === 'serpapi' && !isSerpApiConfigured()) {
    return { ...base, source: 'unavailable', status: 'unavailable', message: 'SERPAPI_API_KEY is not configured. No flight data available.' };
  }

  try {
    let options = provider === 'amadeus' ? await searchAmadeus(p) : await searchSerpApi(p);
    if (p.maxPrice) options = options.filter((o) => o.totalPrice <= p.maxPrice!);
    options.sort((a, b) =>
      p.sortBy === 'duration'
        ? (a.outbound.durationMinutes ?? 1e9) - (b.outbound.durationMinutes ?? 1e9)
        : a.totalPrice - b.totalPrice,
    );
    options = options.slice(0, p.maxResults ?? 6);
    if (options.length === 0) {
      return { ...base, status: 'no_results', message: 'No flights matched these criteria.', data: [] };
    }
    return { ...base, status: 'ok', data: options };
  } catch (err) {
    logger.warn({ err }, 'Flight search failed');
    return { ...base, source: 'unavailable', status: 'error', message: (err as Error).message };
  }
}

/* ----------------------------- Amadeus ----------------------------- */

interface AmadeusSegment {
  departure: { iataCode: string; at: string };
  arrival: { iataCode: string; at: string };
  carrierCode: string;
  number: string;
}
interface AmadeusOffer {
  id: string;
  itineraries: { duration: string; segments: AmadeusSegment[] }[];
  price: { grandTotal: string; currency: string };
}

async function searchAmadeus(p: FlightSearchParams): Promise<FlightOption[]> {
  const res = await amadeusGet<{ data: AmadeusOffer[]; dictionaries?: { carriers?: Record<string, string> } }>(
    '/v2/shopping/flight-offers',
    {
      originLocationCode: p.originIata,
      destinationLocationCode: p.destinationIata,
      departureDate: p.departureDate,
      returnDate: p.returnDate ?? undefined,
      adults: p.adults,
      currencyCode: p.currency,
      nonStop: p.nonStopOnly ? 'true' : undefined,
      maxPrice: p.maxPrice ? Math.floor(p.maxPrice) : undefined,
      max: 20,
    },
  );
  const carriers = res.dictionaries?.carriers ?? {};

  const toLeg = (it: AmadeusOffer['itineraries'][number]): FlightLeg => {
    const first = it.segments[0]!;
    const last = it.segments[it.segments.length - 1]!;
    return {
      airline: carriers[first.carrierCode] ?? first.carrierCode,
      flightNumbers: it.segments.map((s) => `${s.carrierCode}${s.number}`),
      departureAirport: first.departure.iataCode,
      departureTime: first.departure.at,
      arrivalAirport: last.arrival.iataCode,
      arrivalTime: last.arrival.at,
      durationMinutes: isoDurationToMinutes(it.duration),
      stops: it.segments.length - 1,
    };
  };

  return (res.data ?? []).map((o) => {
    const outbound = toLeg(o.itineraries[0]!);
    const inbound = o.itineraries[1] ? toLeg(o.itineraries[1]) : null;
    // Amadeus offer ids ("1", "2"...) restart every search, so build a stable id.
    const key = [outbound, inbound].filter(Boolean).map((l) => `${l!.flightNumbers.join('_')}${l!.departureTime.replace(/\D/g, '')}`);
    return {
    id: `am-${key.join('-')}-${o.price.grandTotal}`,
    provider: 'amadeus',
    outbound,
    inbound,
    totalPrice: Number(o.price.grandTotal),
    currency: o.price.currency,
    travellers: p.adults,
    priceNote: `Grand total for ${p.adults} traveller(s)${p.returnDate ? ', round trip' : ', one way'}`,
    source: 'live_api' as const,
    };
  });
}

/* ----------------------------- SerpApi (Google Flights) ----------------------------- */

interface SerpFlightSeg {
  departure_airport: { id: string; time: string };
  arrival_airport: { id: string; time: string };
  duration: number;
  airline: string;
  flight_number: string;
}
interface SerpFlightGroup {
  flights: SerpFlightSeg[];
  total_duration: number;
  price?: number;
}

async function searchSerpApi(p: FlightSearchParams): Promise<FlightOption[]> {
  const res = await serpApiSearch<{
    best_flights?: SerpFlightGroup[];
    other_flights?: SerpFlightGroup[];
    search_metadata?: { google_flights_url?: string };
    error?: string;
  }>({
    engine: 'google_flights',
    departure_id: p.originIata,
    arrival_id: p.destinationIata,
    outbound_date: p.departureDate,
    return_date: p.returnDate ?? undefined,
    type: p.returnDate ? 1 : 2, // 1 = round trip, 2 = one way
    adults: p.adults,
    currency: p.currency,
    hl: 'en',
    stops: p.nonStopOnly ? 1 : undefined,
    max_price: p.maxPrice ? Math.floor(p.maxPrice) : undefined,
    sort_by: p.sortBy === 'duration' ? 5 : 2,
  });
  if (res.error) throw new Error(res.error);

  const groups = [...(res.best_flights ?? []), ...(res.other_flights ?? [])].filter((g) => typeof g.price === 'number');
  const toIso = (t: string) => t.replace(' ', 'T');

  return groups.map((g) => {
    const first = g.flights[0]!;
    const last = g.flights[g.flights.length - 1]!;
    return {
      // Deterministic id: same flight + time + price => same id across searches
      id: `gf-${g.flights.map((f) => f.flight_number.replace(/\s/g, '')).join('_')}-${first.departure_airport.time.replace(/\D/g, '')}-${g.price}`,
      provider: 'serpapi:google_flights',
      outbound: {
        airline: first.airline,
        flightNumbers: g.flights.map((f) => f.flight_number),
        departureAirport: first.departure_airport.id,
        departureTime: toIso(first.departure_airport.time),
        arrivalAirport: last.arrival_airport.id,
        arrivalTime: toIso(last.arrival_airport.time),
        durationMinutes: g.total_duration,
        stops: g.flights.length - 1,
      },
      inbound: null,
      totalPrice: g.price!,
      currency: p.currency,
      travellers: p.adults,
      priceNote: p.returnDate
        ? `Google Flights round-trip price for ${p.adults} traveller(s); return flight is chosen at booking`
        : `Google Flights one-way price for ${p.adults} traveller(s)`,
      bookingUrl: res.search_metadata?.google_flights_url,
      source: 'live_api' as const,
    };
  });
}
