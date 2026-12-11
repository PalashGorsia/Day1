import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import { searchPlaces } from '../services/places.service';
import { toJson } from './toolUtils';

export const searchPlacesTool = tool(
  async (input) => toJson(await searchPlaces(input)),
  {
    name: 'searchPlaces',
    description:
      'Find LIVE tourist attractions, restaurants, activities and sightseeing spots at the destination via Google Places. ' +
      "Call it once per category that matches the user's interests (e.g. beaches, restaurants, attractions, nightlife). " +
      'Use the returned place names in the itinerary; do not invent places.',
    schema: z.object({
      destination: z.string().min(2).describe('City or area, e.g. "Goa"'),
      category: z
        .string()
        .min(3)
        .describe('What to look for, e.g. "tourist attractions", "restaurants", "beaches", "water sports", "nightlife"'),
      query: z.string().nullable().describe('Optional refinement such as "seafood", "budget", "family friendly", or null'),
    }),
  },
);
