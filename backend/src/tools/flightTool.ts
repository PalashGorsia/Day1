/**
 * searchFlights tool.
 *
 * `tool()` bundles three things the LLM needs:
 *   - name         → what the model writes in tool_calls[].function.name
 *   - description  → how the model decides WHEN to call it
 *   - schema (zod) → converted to JSON Schema = the function's `parameters`;
 *                    LangChain also validates the model's arguments against it.
 */
import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import { env } from '../config/env';
import { searchFlights } from '../services/flight.service';
import { iataCode, isoDate, readAgentState, todayIso, toJson, toolError } from './toolUtils';

export const searchFlightsTool = tool(
  async (input) => {
    if (input.departureDate < todayIso()) return toolError('flights', 'departureDate is in the past');
    if (input.returnDate && input.returnDate < input.departureDate) return toolError('flights', 'returnDate is before departureDate');

    const state = readAgentState();
    const result = await searchFlights({
      ...input,
      currency: state?.requirements.currency ?? env.DEFAULT_CURRENCY,
    });
    return toJson(result);
  },
  {
    name: 'searchFlights',
    description:
      'Search LIVE flight offers between two airports and compare prices, airlines and timings. ' +
      'Returns real offers with ids and total prices for all travellers. ' +
      'To find cheaper alternatives, call again with maxPrice and/or sortBy="price". ' +
      'If status is "unavailable" or "error", do NOT invent flights.',
    schema: z.object({
      originIata: iataCode('IATA airport/city code of the origin, e.g. DEL for Delhi'),
      destinationIata: iataCode('IATA airport code of the destination, e.g. GOI for Goa (Dabolim) or GOX (Mopa)'),
      departureDate: isoDate,
      returnDate: isoDate.nullable().describe('Return date (YYYY-MM-DD) for a round trip, or null for one way'),
      adults: z.number().int().min(1).max(9).describe('Number of adult travellers'),
      maxPrice: z.number().positive().nullable().describe('Maximum total price for all travellers, or null'),
      nonStopOnly: z.boolean().default(false).describe('Only direct flights'),
      sortBy: z.enum(['price', 'duration']).default('price').describe('Sort results by lowest price or shortest duration'),
    }),
  },
);
