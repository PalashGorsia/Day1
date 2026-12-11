import { tool } from '@openai/agents';
import { z } from 'zod';
import type { FloristContext } from '../context.js';
import { OrderDraft, dollars } from '../domain/types.js';
import { priceOrder } from '../services/orders.js';
import { ctxOf } from './util.js';

export const getQuoteTool = tool<any, FloristContext>({
  name: 'get_quote',
  description:
    'Itemised price for an order: items, delivery or venue setup, rush fee, tax, total and the amount due now (deposit / ' +
    'pay in full / invoice). This is the ONLY source of prices. Quote these figures exactly.',
  parameters: z.object({ order: OrderDraft }),
  execute: async ({ order }, rc) => {
    try {
      const q = priceOrder(ctxOf(rc), order);
      return {
        lines: q.lines.map((l) => ({ label: l.label, amount: dollars(l.cents) })),
        subtotal: dollars(q.subtotalCents),
        tax: dollars(q.taxCents),
        total: dollars(q.totalCents),
        dueNow: dollars(q.dueNowCents),
        paymentTerms: q.dueNowLabel,
        notes: q.notes,
      };
    } catch (e) {
      return `Cannot quote: ${(e as Error).message}`;
    }
  },
});
