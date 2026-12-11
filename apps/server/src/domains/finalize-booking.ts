import { ToolError, type ToolContext } from '../agent/core/tool-registry.js';
import type { BookingResult } from '../services/booking.service.js';
import { transition } from '../state/state-machine.js';

/** Applies the outcome of a booking attempt to the conversation and shapes the tool result. */
export function finalizeBooking(ctx: ToolContext, result: BookingResult): Record<string, unknown> {
  const { conv } = ctx;
  if (result.ok) {
    conv.stage = transition(conv.stage, 'BOOKING_DONE');
    if (!conv.bookingRefs.includes(result.booking.ref)) conv.bookingRefs.push(result.booking.ref);
    ctx.bookingRef = result.booking.ref;
    return { booked: result.booking, duplicate: result.duplicate };
  }
  // Conflict: go back to re-check; the user must pick something else.
  conv.stage = transition(conv.stage, 'AVAILABILITY_INVALIDATED');
  conv.availabilityKey = undefined;
  throw new ToolError(
    result.code,
    result.message,
    'Apologise briefly, offer the alternatives, and call update_booking_details with the user\'s new choice.',
    result.alternatives,
  );
}
