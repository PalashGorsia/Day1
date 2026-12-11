import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import { env } from '../config/env';
import { searchHotels } from '../services/hotel.service';
import { isoDate, readAgentState, todayIso, toJson, toolError } from './toolUtils';

export const searchHotelsTool = tool(
  async (input) => {
    if (input.checkInDate < todayIso()) return toolError('hotels', 'checkInDate is in the past');
    if (input.checkOutDate <= input.checkInDate) return toolError('hotels', 'checkOutDate must be after checkInDate');

    const state = readAgentState();
    const result = await searchHotels({
      ...input,
      currency: state?.requirements.currency ?? env.DEFAULT_CURRENCY,
    });
    return toJson(result);
  },
  {
    name: 'searchHotels',
    description:
      'Search LIVE hotel availability and prices for given dates. Compares price per night, total stay price, ' +
      'star rating and guest rating. Use maxPricePerNight / sortBy="price" to find cheaper options when over budget. ' +
      'If status is "unavailable" or "error", do NOT invent hotels.',
    schema: z.object({
      destination: z.string().min(2).describe('Destination city/area name, e.g. "Goa" or "North Goa"'),
      destinationIata: z.string().length(3).nullable().describe('IATA city code (used by some providers), e.g. GOI'),
      checkInDate: isoDate,
      checkOutDate: isoDate,
      adults: z.number().int().min(1).max(9).describe('Number of adult travellers'),
      maxPricePerNight: z.number().positive().nullable().describe('Maximum price per night, or null'),
      minStars: z.number().int().min(1).max(5).nullable().describe('Minimum hotel star class, or null'),
      sortBy: z.enum(['price', 'rating']).default('price'),
      keywords: z.string().nullable().describe('Optional area/feature keywords, e.g. "near Baga beach", or null'),
    }),
  },
);
