import { tool } from '@openai/agents';
import { z } from 'zod';
import type { FloristContext } from '../context.js';
import { hasBlockers } from '../domain/policy.js';
import { OrderDraft, dollars } from '../domain/types.js';
import { book, cancel, cancellationPreview, modify, ownedBooking, previewOrder, validate } from '../services/orders.js';
import { ctxOf } from './util.js';

const Acks = z
  .array(z.string())
  .describe('Codes of "warn" findings that you raised with the customer and they explicitly confirmed, e.g. ["ITEM_TONE_MISMATCH"]');

/** Ask the customer only when the action would actually go through; otherwise let the tool explain the refusal. */
function wouldPass(ctx: FloristContext, order: z.infer<typeof OrderDraft>, acks: string[], excludeBookingId?: string): boolean {
  if (!ctx.customer) return false;
  const f = validate(ctx, order, excludeBookingId);
  return !hasBlockers(f) && f.every((x) => x.severity !== 'warn' || acks.includes(x.code));
}

export const createBookingTool = tool<any, FloristContext>({
  name: 'create_booking',
  description:
    'Book the order. Call only after validate_order and get_quote, and after the customer said they want to book. ' +
    'The customer is then shown the final summary and must approve it; payment is taken at the shop counter or by link.',
  parameters: z.object({ order: OrderDraft, acknowledgedWarningCodes: Acks }),
  needsApproval: async (rc, input) => wouldPass(ctxOf(rc as any), input.order, input.acknowledgedWarningCodes),
  execute: async ({ order, acknowledgedWarningCodes }, rc) => {
    const r = book(ctxOf(rc), order, acknowledgedWarningCodes);
    return r.ok ? { booked: true, bookingId: r.value.id, status: r.value.status, message: r.message } : { booked: false, message: r.message, findings: r.findings };
  },
});

export const lookupBookingTool = tool<any, FloristContext>({
  name: 'lookup_booking',
  description: "Show one of the identified customer's bookings by id, or list all of them when bookingId is null.",
  parameters: z.object({ bookingId: z.string().nullable() }),
  execute: async ({ bookingId }, rc) => {
    const ctx = ctxOf(rc);
    if (!ctx.customer) return 'Identify the customer first (get_customer_profile).';
    const list = bookingId ? [ownedBooking(ctx, bookingId)] : ctx.repo.bookingsForCustomer(ctx.customer.id).map((b) => ({ ok: true as const, value: b, message: '' }));
    return list.map((r) =>
      r.ok ? { id: r.value.id, status: r.value.status, total: dollars(r.value.totalCents), paid: dollars(r.value.dueNowCents), order: r.value.order } : r.message,
    );
  },
});

export const modifyBookingTool = tool<any, FloristContext>({
  name: 'modify_booking',
  description: 'Replace the order details of an existing booking (date, items, address, card...). Pass the complete new order. Needs customer approval.',
  parameters: z.object({ bookingId: z.string(), order: OrderDraft, acknowledgedWarningCodes: Acks }),
  needsApproval: async (rc, input) => {
    const ctx = ctxOf(rc as any);
    const owned = ownedBooking(ctx, input.bookingId);
    return owned.ok && wouldPass(ctx, input.order, input.acknowledgedWarningCodes, owned.value.id);
  },
  execute: async ({ bookingId, order, acknowledgedWarningCodes }, rc) => {
    const r = modify(ctxOf(rc), bookingId, order, acknowledgedWarningCodes);
    return r.ok ? { updated: true, message: r.message } : { updated: false, message: r.message, findings: r.findings };
  },
});

export const cancellationTermsTool = tool<any, FloristContext>({
  name: 'get_cancellation_terms',
  description: 'Explain what cancelling a booking would mean (refund or charges) without cancelling it. Use before cancel_booking.',
  parameters: z.object({ bookingId: z.string() }),
  execute: async ({ bookingId }, rc) => {
    const r = cancellationPreview(ctxOf(rc), bookingId);
    return r.ok ? { canCancel: r.value.allowed, refund: dollars(r.value.refundCents), terms: r.value.reason } : r.message;
  },
});

export const cancelBookingTool = tool<any, FloristContext>({
  name: 'cancel_booking',
  description: 'Cancel a booking after explaining the terms from get_cancellation_terms. Needs customer approval.',
  parameters: z.object({ bookingId: z.string() }),
  needsApproval: async (rc, { bookingId }) => {
    const r = cancellationPreview(ctxOf(rc as any), bookingId);
    return r.ok && r.value.allowed;
  },
  execute: async ({ bookingId }, rc) => {
    const r = cancel(ctxOf(rc), bookingId);
    return r.ok ? { cancelled: true, message: r.message } : { cancelled: false, message: r.message };
  },
});

/** What the CLI shows the customer for an approval request. */
export function describeApproval(ctx: FloristContext, toolName: string, argsJson: string): { title: string; body: string } {
  let args: any;
  try {
    args = JSON.parse(argsJson);
  } catch {
    return { title: `Approve ${toolName}?`, body: argsJson };
  }
  switch (toolName) {
    case 'create_booking':
      return { title: 'Confirm this booking?', body: previewOrder(ctx, args.order).text };
    case 'modify_booking': {
      const prev = ownedBooking(ctx, args.bookingId);
      const before = prev.ok ? `Current total ${dollars(prev.value.totalCents)}\n\n` : '';
      return { title: `Apply these changes to ${args.bookingId}?`, body: before + previewOrder(ctx, args.order, args.bookingId).text };
    }
    case 'cancel_booking': {
      const r = cancellationPreview(ctx, args.bookingId);
      return { title: `Cancel booking ${args.bookingId}?`, body: r.ok ? `${r.value.reason}\nRefund: ${dollars(r.value.refundCents)}` : r.message };
    }
    default:
      return { title: `Approve ${toolName}?`, body: JSON.stringify(args, null, 2) };
  }
}
