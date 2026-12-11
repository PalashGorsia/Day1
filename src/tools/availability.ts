import { tool } from '@openai/agents';
import { z } from 'zod';
import type { FloristContext } from '../context.js';
import { LocalDateTime, OrderItem } from '../domain/types.js';
import { checkAvailability } from '../services/orders.js';
import { ctxOf } from './util.js';

export const checkAvailabilityTool = tool<any, FloristContext>({
  name: 'check_availability',
  description:
    'Check whether arrangements can be made for a delivery date (flower seasonality, with in-season substitutes) and how busy ' +
    'that delivery window and day are.',
  parameters: z.object({ items: z.array(OrderItem).min(1), deliveryDateTime: LocalDateTime }),
  execute: async ({ items, deliveryDateTime }, rc) => checkAvailability(ctxOf(rc), items, deliveryDateTime),
});
