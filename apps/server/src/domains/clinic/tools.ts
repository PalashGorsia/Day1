import { z } from 'zod';
import { defineTool, ToolError } from '../../agent/core/tool-registry.js';
import { SPECIALTIES } from './definition.js';

const PART_OF_DAY = {
  morning: (t: string) => t < '12:00',
  afternoon: (t: string) => t >= '12:00' && t < '16:00',
  evening: (t: string) => t >= '16:00',
} as const;

export const listDoctors = defineTool({
  name: 'list_doctors',
  description: 'List the clinic\'s doctors, optionally filtered by specialty. Use when the user asks who is available or wants a specific doctor.',
  input: z.object({ specialty: z.enum(SPECIALTIES).optional() }),
  stages: 'any',
  domains: ['clinic'],
  async handler({ specialty }, ctx) {
    return { doctors: await ctx.services.availability.listDoctors(specialty) };
  },
});

export const checkClinicAvailability = defineTool({
  name: 'check_clinic_availability',
  description:
    'Browse open appointment slots (max 5, nearest first). Use when the user is vague about time (e.g. "evening", "sometime Friday") or asks what is free. ' +
    'This does NOT save anything: after the user picks a slot, call update_booking_details with preferredDate/preferredTime.',
  input: z.object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    time: z.string().regex(/^\d{2}:\d{2}$/).optional(),
    partOfDay: z.enum(['morning', 'afternoon', 'evening']).optional(),
    specialty: z.enum(SPECIALTIES).optional(),
    doctorId: z.string().optional(),
  }),
  stages: 'any',
  domains: ['clinic'],
  async handler(args, ctx) {
    const specialty = args.specialty ?? (ctx.conv.slots.specialty as string | undefined);
    const date = args.date ?? (ctx.conv.slots.preferredDate as string | undefined);
    if (!specialty || !date) {
      throw new ToolError('MISSING_CONTEXT', 'Need both a specialty and a date to look up slots.', 'Ask the user for the missing detail first.');
    }
    if (date < ctx.today) throw new ToolError('PAST_DATE', `${date} is in the past.`);
    let slots = await ctx.services.availability.findClinicSlots({
      specialty,
      date,
      time: args.time,
      doctorId: args.doctorId,
      limit: 30,
    });
    if (args.partOfDay) slots = slots.filter((s) => PART_OF_DAY[args.partOfDay!](s.time));
    return { slots: slots.slice(0, 5) };
  },
});
