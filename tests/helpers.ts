import { openDb } from '../src/db/client.js';
import { makeContext, type FloristContext } from '../src/context.js';
import type { OrderDraft, PolicyEnv } from '../src/domain/types.js';
import { policyEnv } from '../src/services/orders.js';

/** Friday 11 Dec 2026, 09:00 local. */
export const NOW = '2026-12-11T09:00';

export function freshCtx(now = NOW, customerContact?: string): FloristContext {
  const ctx = makeContext(openDb(':memory:'), { now: () => new Date(now), sessionId: 'test' });
  if (customerContact) ctx.customer = ctx.repo.customerByContact(customerContact);
  return ctx;
}

export function order(partial: Partial<OrderDraft> & Pick<OrderDraft, 'occasion' | 'items' | 'deliveryDateTime'>): OrderDraft {
  return {
    eventDateTime: null,
    locationId: null,
    address: '12 Elm St',
    ward: null,
    recipientName: null,
    cardMessage: null,
    recurringWeekly: null,
    specialInstructions: null,
    ...partial,
  };
}

export const item = (arrangementId: string, quantity = 1) => ({ arrangementId, quantity });

export function envFor(ctx: FloristContext, o: OrderDraft, overrides: Partial<PolicyEnv> = {}): PolicyEnv {
  return { ...policyEnv(ctx, o), ...overrides };
}
