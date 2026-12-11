import { tool } from '@openai/agents';
import { z } from 'zod';
import type { FloristContext } from '../context.js';
import { OCCASIONS } from '../domain/occasions.js';
import { searchCatalog } from '../services/orders.js';
import { ctxOf } from './util.js';

export const searchCatalogTool = tool<any, FloristContext>({
  name: 'search_catalog',
  description:
    'Search the shop catalog. Results are already filtered to items appropriate for the occasion and annotated for this customer ' +
    '(pet safety, allergies, seasonality for the delivery date). Always use this before recommending anything; never invent items or prices.',
  parameters: z.object({
    occasion: z.enum(OCCASIONS),
    maxPriceDollars: z.number().nullable().describe('Per-item budget ceiling, if the customer gave one'),
    colors: z.array(z.string()).nullable().describe('Preferred colours, e.g. ["white"] or ["blush","ivory"]'),
    category: z.enum(['arrangement', 'addon']).nullable(),
    deliveryDate: z.string().nullable().describe('YYYY-MM-DD, so out-of-season flowers are flagged'),
  }),
  execute: async (input, rc) => {
    const results = searchCatalog(ctxOf(rc), input);
    return results.length ? results : 'No catalog items match. Relax the colour or budget filter.';
  },
});

export const findDeliveryLocationTool = tool<any, FloristContext>({
  name: 'find_delivery_location',
  description:
    'Look up a known delivery location (funeral home, church, hospital, venue, office) by name or street, to get its id, ' +
    'delivery hours and rules (e.g. hospital wards that ban flowers). Private homes are not listed: use the street address instead.',
  parameters: z.object({
    query: z.string().nullable().describe('Name or part of the address, e.g. "Greenlawn" or "Mercy"'),
    type: z.enum(['funeral_home', 'hospital', 'venue', 'office', 'place_of_worship']).nullable(),
  }),
  execute: async ({ query, type }, rc) => {
    const found = ctxOf(rc).repo.findLocations(query, type);
    if (!found.length) return 'No matching location on file. Ask for the full street address and use it as the order address.';
    return found.map((l) => ({ id: l.id, name: l.name, type: l.type, address: l.address, deliveryHours: `${l.openHour}:00-${l.closeHour}:00`, rules: l.rules }));
  },
});
