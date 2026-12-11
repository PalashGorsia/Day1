/**
 * Hotel search service with pluggable providers (Amadeus Enterprise or
 * SerpApi Google Hotels). Normalises into HotelOption[]; never invents prices
 * or availability.
 */
import { env } from '../config/env';
import type { HotelOption, ToolResult } from '../types/travel';
import { amadeusGet, isAmadeusConfigured } from './amadeus.client';
import { isSerpApiConfigured, serpApiSearch } from './serpapi.client';
import { logger } from '../utils/logger';

export interface HotelSearchParams {
  destination: string; // city name (Google Hotels query)
  destinationIata?: string | null; // IATA city code (Amadeus)
  checkInDate: string;
  checkOutDate: string;
  adults: number;
  currency: string;
  maxPricePerNight?: number | null;
  minStars?: number | null;
  sortBy?: 'price' | 'rating';
  keywords?: string | null; // e.g. "near Baga beach"
  maxResults?: number;
}

export function nightsBetween(checkIn: string, checkOut: string): number {
  const ms = new Date(`${checkOut}T00:00:00Z`).getTime() - new Date(`${checkIn}T00:00:00Z`).getTime();
  return Math.max(1, Math.round(ms / 86_400_000));
}

export async function searchHotels(p: HotelSearchParams): Promise<ToolResult<HotelOption[]>> {
  const provider = env.HOTEL_PROVIDER;
  const base = { source: 'live_api' as const, provider, fetchedAt: new Date().toISOString() };

  if (provider === 'amadeus' && !isAmadeusConfigured()) {
    return { ...base, source: 'unavailable', status: 'unavailable', message: 'Amadeus credentials are not configured. No hotel data available.' };
  }
  if (provider === 'serpapi' && !isSerpApiConfigured()) {
    return { ...base, source: 'unavailable', status: 'unavailable', message: 'SERPAPI_API_KEY is not configured. No hotel data available.' };
  }

  try {
    let hotels = provider === 'amadeus' ? await searchAmadeus(p) : await searchSerpApi(p);
    hotels = hotels.filter((h) => h.available && h.totalPrice !== null);
    if (p.maxPricePerNight) hotels = hotels.filter((h) => (h.pricePerNight ?? Infinity) <= p.maxPricePerNight!);
    if (p.minStars) hotels = hotels.filter((h) => h.starRating === null || h.starRating >= p.minStars!);
    hotels.sort((a, b) =>
      p.sortBy === 'rating' ? (b.guestRating ?? 0) - (a.guestRating ?? 0) : (a.totalPrice ?? Infinity) - (b.totalPrice ?? Infinity),
    );
    hotels = hotels.slice(0, p.maxResults ?? 6);
    if (hotels.length === 0) return { ...base, status: 'no_results', message: 'No available hotels matched these criteria.', data: [] };
    return { ...base, status: 'ok', data: hotels };
  } catch (err) {
    logger.warn({ err }, 'Hotel search failed');
    return { ...base, source: 'unavailable', status: 'error', message: (err as Error).message };
  }
}

/* ----------------------------- Amadeus ----------------------------- */

async function searchAmadeus(p: HotelSearchParams): Promise<HotelOption[]> {
  if (!p.destinationIata) throw new Error('Amadeus hotel search needs a destinationIata city code');
  const nights = nightsBetween(p.checkInDate, p.checkOutDate);
  const rooms = Math.max(1, Math.ceil(p.adults / 2));

  // Step 1: hotels in the city
  const list = await amadeusGet<{ data: { hotelId: string }[] }>('/v1/reference-data/locations/hotels/by-city', {
    cityCode: p.destinationIata,
    ratings: p.minStars ? [1, 2, 3, 4, 5].filter((r) => r >= p.minStars!).join(',') : undefined,
  });
  const ids = (list.data ?? []).slice(0, 25).map((h) => h.hotelId);
  if (ids.length === 0) return [];

  // Step 2: live offers (price + availability) for those hotels
  const offers = await amadeusGet<{
    data: {
      available: boolean;
      hotel: { hotelId: string; name: string; rating?: string; latitude?: number; longitude?: number };
      offers?: { price: { total: string; currency: string } }[];
    }[];
  }>('/v3/shopping/hotel-offers', {
    hotelIds: ids.join(','),
    adults: Math.min(p.adults, 9),
    checkInDate: p.checkInDate,
    checkOutDate: p.checkOutDate,
    roomQuantity: rooms,
    currency: p.currency,
    bestRateOnly: 'true',
  });

  return (offers.data ?? []).map((d) => {
    const total = d.offers?.[0] ? Number(d.offers[0].price.total) : null;
    return {
      id: `amadeus-${d.hotel.hotelId}`,
      provider: 'amadeus',
      name: d.hotel.name,
      starRating: d.hotel.rating ? Number(d.hotel.rating) : null,
      guestRating: null,
      reviewCount: null,
      address: null,
      latitude: d.hotel.latitude ?? null,
      longitude: d.hotel.longitude ?? null,
      pricePerNight: total !== null ? Math.round(total / nights) : null,
      totalPrice: total,
      currency: d.offers?.[0]?.price.currency ?? p.currency,
      nights,
      rooms,
      amenities: [],
      available: d.available,
      source: 'live_api' as const,
    };
  });
}

/* ----------------------------- SerpApi (Google Hotels) ----------------------------- */

interface SerpProperty {
  name: string;
  property_token?: string;
  link?: string;
  gps_coordinates?: { latitude: number; longitude: number };
  rate_per_night?: { extracted_lowest?: number };
  total_rate?: { extracted_lowest?: number };
  extracted_hotel_class?: number;
  overall_rating?: number;
  reviews?: number;
  amenities?: string[];
  type?: string;
}

async function searchSerpApi(p: HotelSearchParams): Promise<HotelOption[]> {
  const nights = nightsBetween(p.checkInDate, p.checkOutDate);
  const res = await serpApiSearch<{ properties?: SerpProperty[]; error?: string }>({
    engine: 'google_hotels',
    q: [p.keywords, 'hotels in', p.destination].filter(Boolean).join(' '),
    check_in_date: p.checkInDate,
    check_out_date: p.checkOutDate,
    adults: p.adults,
    currency: p.currency,
    hl: 'en',
    sort_by: p.sortBy === 'rating' ? 8 : 3, // 3 = lowest price, 8 = highest rating
    max_price: p.maxPricePerNight ? Math.floor(p.maxPricePerNight) : undefined,
    hotel_class: p.minStars ? [2, 3, 4, 5].filter((s) => s >= p.minStars!).join(',') : undefined,
  });
  if (res.error) throw new Error(res.error);

  return (res.properties ?? []).map((h, i) => {
    const perNight = h.rate_per_night?.extracted_lowest ?? null;
    const total = h.total_rate?.extracted_lowest ?? (perNight !== null ? perNight * nights : null);
    return {
      id: `gh-${h.property_token ?? i}`,
      provider: 'serpapi:google_hotels',
      name: h.name,
      starRating: h.extracted_hotel_class ?? null,
      guestRating: h.overall_rating ?? null,
      reviewCount: h.reviews ?? null,
      address: null,
      latitude: h.gps_coordinates?.latitude ?? null,
      longitude: h.gps_coordinates?.longitude ?? null,
      pricePerNight: perNight,
      totalPrice: total,
      currency: p.currency,
      nights,
      rooms: 1,
      amenities: (h.amenities ?? []).slice(0, 8),
      available: perNight !== null, // Google only shows a rate when rooms are bookable for these dates
      bookingUrl: h.link,
      source: 'live_api' as const,
    };
  });
}
