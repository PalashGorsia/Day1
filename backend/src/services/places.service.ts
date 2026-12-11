/**
 * Google Places API (New) — Text Search.
 * Docs: https://developers.google.com/maps/documentation/places/web-service/text-search
 */
import { env } from '../config/env';
import type { PlaceResult, ToolResult } from '../types/travel';
import { fetchJson } from '../utils/http';
import { logger } from '../utils/logger';

export interface PlacesSearchParams {
  destination: string;
  category: string; // attractions | restaurants | activities | beaches | nightlife | shopping | ...
  query?: string | null; // free-text refinement, e.g. "seafood", "water sports"
  maxResults?: number;
}

const FIELD_MASK = [
  'places.id',
  'places.displayName',
  'places.formattedAddress',
  'places.rating',
  'places.userRatingCount',
  'places.priceLevel',
  'places.editorialSummary',
  'places.googleMapsUri',
  'places.location',
  'places.primaryTypeDisplayName',
].join(',');

interface GooglePlace {
  id: string;
  displayName?: { text: string };
  formattedAddress?: string;
  rating?: number;
  userRatingCount?: number;
  priceLevel?: string;
  editorialSummary?: { text: string };
  googleMapsUri?: string;
  location?: { latitude: number; longitude: number };
  primaryTypeDisplayName?: { text: string };
}

export async function searchPlaces(p: PlacesSearchParams): Promise<ToolResult<PlaceResult[]>> {
  const base = { source: 'live_api' as const, provider: 'google_places', fetchedAt: new Date().toISOString() };
  if (!env.GOOGLE_PLACES_API_KEY) {
    return { ...base, source: 'unavailable', status: 'unavailable', message: 'GOOGLE_PLACES_API_KEY is not configured. No places data available.' };
  }

  const textQuery = `${p.query ? `${p.query} ` : ''}${p.category} in ${p.destination}`;
  try {
    const res = await fetchJson<{ places?: GooglePlace[] }>('Google Places', 'https://places.googleapis.com/v1/places:searchText', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': env.GOOGLE_PLACES_API_KEY,
        'X-Goog-FieldMask': FIELD_MASK,
      },
      body: JSON.stringify({ textQuery, pageSize: Math.min(p.maxResults ?? 8, 20), languageCode: 'en' }),
    });

    const places: PlaceResult[] = (res.places ?? []).map((pl) => ({
      id: pl.id,
      name: pl.displayName?.text ?? 'Unknown',
      category: pl.primaryTypeDisplayName?.text ?? p.category,
      address: pl.formattedAddress ?? null,
      rating: pl.rating ?? null,
      userRatingCount: pl.userRatingCount ?? null,
      priceLevel: pl.priceLevel?.replace('PRICE_LEVEL_', '').toLowerCase() ?? null,
      summary: pl.editorialSummary?.text ?? null,
      mapsUrl: pl.googleMapsUri ?? null,
      latitude: pl.location?.latitude ?? null,
      longitude: pl.location?.longitude ?? null,
      source: 'live_api',
    }));

    if (places.length === 0) return { ...base, status: 'no_results', message: `No results for "${textQuery}"`, data: [] };
    return { ...base, status: 'ok', data: places };
  } catch (err) {
    logger.warn({ err }, 'Places search failed');
    return { ...base, source: 'unavailable', status: 'error', message: (err as Error).message };
  }
}
