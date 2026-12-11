import { z } from 'zod';
import { defineTool, ToolError } from '../../agent/core/tool-registry.js';

export const searchCatalog = defineTool({
  name: 'search_catalog',
  description:
    'Search in-stock flowers/arrangements with prices (max 5). Use when the user wants suggestions, asks what you have, or names a budget/occasion/colour. Never quote products or prices that did not come from this tool.',
  input: z.object({
    query: z.string().max(100).optional(),
    occasion: z.string().max(60).optional(),
    color: z.string().max(40).optional(),
    maxPrice: z.number().positive().optional(),
  }),
  stages: 'any',
  domains: ['florist'],
  async handler(args, ctx) {
    return { products: await ctx.services.catalog.search(args) };
  },
});

export const checkDeliveryAvailability = defineTool({
  name: 'check_delivery_availability',
  description:
    'Check which time windows (morning/afternoon/evening) are open on a date. Same-day orders need about 2 hours of lead time. Does NOT save anything.',
  input: z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }),
  stages: 'any',
  domains: ['florist'],
  async handler({ date }, ctx) {
    if (date < ctx.today) throw new ToolError('PAST_DATE', `${date} is in the past.`);
    const windows = await ctx.services.availability.findDeliveryWindows(date, {
      now: ctx.now,
      tz: ctx.tz,
      today: ctx.today,
    });
    return { date, windows };
  },
});
