import { tool } from '@openai/agents';
import { z } from 'zod';
import type { FloristContext } from '../context.js';
import { OrderDraft } from '../domain/types.js';
import { validate } from '../services/orders.js';
import { ctxOf } from './util.js';

export const validateOrderTool = tool<any, FloristContext>({
  name: 'validate_order',
  description:
    'Run the shop rules on a draft order BEFORE proposing it: lead time, delivery hours, event timing, occasion-appropriateness, ' +
    'hospital rules, pet toxicity, allergies, seasonality, capacity and card-message tone. ' +
    '"block" = cannot be booked as is (offer the suggestions); "warn" = must be raised with the customer and confirmed; "info" = useful to mention.',
  parameters: z.object({ order: OrderDraft }),
  execute: async ({ order }, rc) => {
    const findings = validate(ctxOf(rc), order);
    return {
      bookable: !findings.some((f) => f.severity === 'block'),
      findings: findings.length ? findings : 'No issues found.',
    };
  },
});
