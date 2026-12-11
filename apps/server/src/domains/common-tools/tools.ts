import { z } from 'zod';
import { zodToJsonSchema } from 'zod-to-json-schema';
import { defineTool, ToolError, type ToolContext } from '../../agent/core/tool-registry.js';
import { finalizeBooking } from '../finalize-booking.js';
import { applyUpdates, availabilityKeyOf, missingFields, nextQuestionGroup } from '../../state/slot-state.js';
import { transition } from '../../state/state-machine.js';
import type { DomainDefinition } from '../types.js';
import { checkAvailability } from '../availability-check.js';

const TERMINAL = ['BOOKED', 'CANCELLED', 'HANDOFF'];

function fieldProperties(domain: DomainDefinition) {
  const props: Record<string, unknown> = {};
  for (const f of domain.fields) {
    const js = zodToJsonSchema(f.schema, {
      $refStrategy: 'none',
      target: 'jsonSchema7',
      effectStrategy: 'input',
      pipeStrategy: 'input',
    }) as Record<string, unknown>;
    delete js.$schema;
    props[f.key] = { ...js, description: `${f.label}. ${f.ask}` };
  }
  return props;
}

const describeMissing = (domain: DomainDefinition, ctx: ToolContext) =>
  missingFields(domain, ctx.conv.slots).map((f) => ({ key: f.key, label: f.label, ask: f.ask }));

export const updateBookingDetails = defineTool({
  name: 'update_booking_details',
  description:
    'Save booking details the user has provided. Call this EVERY time the user gives or corrects any detail, ' +
    'including several at once. Only include fields the user actually stated; never guess. ' +
    'Resolve relative dates (e.g. "tomorrow") to YYYY-MM-DD using today\'s date from the system prompt. ' +
    'Returns what was accepted, validation errors, what is still missing, and what to do next.',
  input: z.object({ fields: z.record(z.unknown()) }),
  stages: 'any',
  domains: ['clinic', 'florist'],
  parameters: (domain) => ({
    type: 'object',
    properties: {
      fields: {
        type: 'object',
        description: 'Only the fields the user provided in this message.',
        properties: domain ? fieldProperties(domain) : {},
        additionalProperties: false,
      },
    },
    required: ['fields'],
    additionalProperties: false,
  }),
  async handler({ fields }, ctx) {
    const domain = ctx.domain;
    if (!domain) throw new ToolError('NO_ACTIVE_BOOKING', 'No booking type is active yet.');
    const conv = ctx.conv;

    // A finished/cancelled booking: any new details start a fresh one.
    if (TERMINAL.includes(conv.stage)) {
      conv.slots = {};
      conv.availabilityKey = undefined;
      conv.confirmAskedTurn = undefined;
      conv.stage = transition(conv.stage, 'INTENT_SET');
    } else if (conv.stage === 'GREETING' || conv.stage === 'INTENT_DETECTED') {
      conv.stage = transition(conv.stage, 'INTENT_SET');
    }

    const res = applyUpdates(domain, conv.slots, fields, { today: ctx.today });
    conv.slots = res.slots;

    const missing = missingFields(domain, conv.slots);
    const group = nextQuestionGroup(missing);
    let availability: Record<string, unknown> | undefined;
    let summary: string | undefined;
    let nextAction: string;

    if (missing.length) {
      if (conv.stage === 'CHECKING_AVAILABILITY' || conv.stage === 'AWAITING_CONFIRMATION') {
        conv.stage = transition(conv.stage, 'DETAILS_INCOMPLETE');
      }
      conv.availabilityKey = undefined;
      nextAction =
        `Ask the user for: ${group.map((f) => f.label).join(' and ')}` +
        ` (${group.map((f) => f.ask).join(' ')}). Ask naturally in one short message.`;
    } else {
      if (conv.stage === 'COLLECTING') conv.stage = transition(conv.stage, 'DETAILS_COMPLETE');
      else if (conv.stage === 'AWAITING_CONFIRMATION') {
        // Any edit after the summary was shown needs a fresh confirmation.
        conv.stage = transition(conv.stage, 'AVAILABILITY_INVALIDATED');
      }

      const check = await checkAvailability(domain, conv.slots, ctx);
      if (check.ok) {
        conv.stage = transition(conv.stage, 'AVAILABILITY_OK');
        conv.availabilityKey = availabilityKeyOf(domain, conv.slots);
        conv.confirmAskedTurn = conv.turn;
        summary = [domain.summarize(conv.slots), ...check.extraSummary].join('\n');
        nextAction =
          'Show the user this summary and ask them to confirm. Do NOT call confirm_and_book until the user replies with an explicit yes in their NEXT message.';
      } else {
        conv.availabilityKey = undefined;
        availability = { ok: false, reason: check.message, options: check.options };
        nextAction =
          'Tell the user why this is not possible, offer the options (if any), and ask which they prefer. Then call update_booking_details with their choice.';
      }
    }

    return {
      accepted: res.accepted,
      errors: res.errors,
      missing: describeMissing(domain, ctx),
      stage: conv.stage,
      ...(summary ? { summary } : {}),
      ...(availability ? { availability } : {}),
      nextAction,
    };
  },
});

export const getBookingStatus = defineTool({
  name: 'get_booking_status',
  description:
    'Look up an existing booking. Requires the booking reference (e.g. CLN-AB12CD or FLR-XY34ZT) and the last 4 digits of the phone number on the booking for verification.',
  input: z.object({ ref: z.string().min(4), phoneLast4: z.string().regex(/^\d{4}$/) }),
  stages: 'any',
  domains: 'any',
  async handler({ ref, phoneLast4 }, ctx) {
    const ok = await ctx.services.booking.verifyOwnership(ref, phoneLast4);
    if (!ok) throw new ToolError('NOT_FOUND', 'No booking matches that reference and phone number.');
    const bookings = await ctx.services.booking.getStatus(ref);
    return { bookings };
  },
});

export const cancelBooking = defineTool({
  name: 'cancel_booking',
  description:
    'Cancel an existing booking. Only call after the user has explicitly confirmed they want to cancel it. Requires the reference and the last 4 digits of the phone number on the booking.',
  input: z.object({ ref: z.string().min(4), phoneLast4: z.string().regex(/^\d{4}$/) }),
  stages: 'any',
  domains: 'any',
  async handler({ ref, phoneLast4 }, ctx) {
    if (!(await ctx.services.booking.verifyOwnership(ref, phoneLast4))) {
      throw new ToolError('NOT_FOUND', 'No booking matches that reference and phone number.');
    }
    const r = await ctx.services.booking.cancel(ref);
    if (!r.ok) throw new ToolError(r.code, r.message);
    return { cancelled: r.booking };
  },
});

export const handoffToHuman = defineTool({
  name: 'handoff_to_human',
  description:
    'Escalate to a human staff member when the user asks for one, is frustrated, or the request is outside what you can do.',
  input: z.object({ reason: z.string().min(3).max(300) }),
  stages: 'any',
  domains: 'any',
  async handler({ reason }, ctx) {
    ctx.conv.stage = transition(ctx.conv.stage, 'HANDOFF');
    return { handedOff: true, reason, message: 'A staff member will contact the user shortly.' };
  },
});

export const confirmAndBook = defineTool({
  name: 'confirm_and_book',
  description:
    'Create the booking from the saved details. Takes no arguments. Only call this after you have shown the summary and the user has explicitly said yes in a LATER message.',
  input: z.object({}),
  stages: ['AWAITING_CONFIRMATION'],
  domains: ['clinic', 'florist'],
  async handler(_args, ctx) {
    const { conv, domain } = ctx;
    if (!domain) throw new ToolError('NO_ACTIVE_BOOKING', 'No booking in progress.');
    if (conv.confirmAskedTurn === conv.turn) {
      throw new ToolError(
        'CONFIRMATION_REQUIRED',
        'The summary was shown in this same turn.',
        'Present the summary and wait for the user to explicitly confirm in their next message.',
      );
    }
    if (missingFields(domain, conv.slots).length || conv.availabilityKey !== availabilityKeyOf(domain, conv.slots)) {
      throw new ToolError('STALE_DETAILS', 'Details changed since availability was checked.', 'Call update_booking_details again to re-check.');
    }
    const result =
      domain.id === 'clinic'
        ? await ctx.services.booking.bookClinic(conv.sessionId, conv.slots)
        : await ctx.services.booking.bookFlowers(conv.sessionId, conv.slots);
    return finalizeBooking(ctx, result);
  },
});

export const commonTools = [updateBookingDetails, confirmAndBook, getBookingStatus, cancelBooking, handoffToHuman];
