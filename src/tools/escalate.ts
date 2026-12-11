import { tool } from '@openai/agents';
import { z } from 'zod';
import type { FloristContext } from '../context.js';
import { ctxOf } from './util.js';

export const escalateTool = tool<any, FloristContext>({
  name: 'escalate_to_human',
  description:
    'Hand the case to the shop owner: complaints, a distressed customer, policy exceptions (rush weddings, full dates), ' +
    'very large or custom installations, or anything you cannot resolve. Tell the customer someone will call them back.',
  parameters: z.object({
    reason: z.string().describe('What happened and what the customer needs, in one or two sentences'),
    priority: z.enum(['low', 'normal', 'high', 'urgent']).describe('urgent = same-day funeral or an unhappy customer waiting'),
    bookingId: z.string().nullable(),
  }),
  execute: async ({ reason, priority, bookingId }, rc) => {
    const ctx = ctxOf(rc);
    const id = ctx.repo.insertEscalation(
      { customerId: ctx.customer?.id ?? null, bookingId, occasion: ctx.brief?.occasion ?? null, reason, priority },
      ctx.now(),
    );
    const eta = { urgent: '15 minutes', high: '1 hour', normal: '4 business hours', low: '1 business day' }[priority as 'low'];
    return `Escalation #${id} logged (${priority}). The owner will call back within ${eta}${ctx.customer ? '' : ', so make sure you have the customer\'s phone number'}.`;
  },
});
