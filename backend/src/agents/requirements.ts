/**
 * Pure helpers for merging and validating extracted trip requirements.
 * Kept free of LLM/DB calls so they can be unit tested.
 */
import { z } from 'zod';
import type { TripRequirements } from '../types/travel';

/** Schema the LLM fills via structured output. All fields nullable (OpenAI strict mode). */
export const ExtractionSchema = z.object({
  intent: z.enum(['plan_trip', 'modify_plan', 'question', 'smalltalk']),
  resetPlan: z.boolean(),
  requirements: z.object({
    origin: z.string().nullable(),
    originIata: z.string().nullable(),
    destination: z.string().nullable(),
    destinationIata: z.string().nullable(),
    startDate: z.string().nullable().describe('YYYY-MM-DD'),
    endDate: z.string().nullable().describe('YYYY-MM-DD'),
    durationDays: z.number().int().nullable(),
    travellers: z.number().int().nullable(),
    budget: z.number().nullable(),
    currency: z.string().nullable(),
    travelStyle: z.enum(['budget', 'midrange', 'luxury']).nullable(),
    interests: z.array(z.string()).nullable(),
    hotelPreferences: z.string().nullable(),
    foodPreferences: z.string().nullable(),
    notes: z.string().nullable(),
  }),
  preferencesToRemember: z.array(z.object({ key: z.string(), value: z.string() })),
  assumptions: z.array(z.string()),
});

export type Extraction = z.infer<typeof ExtractionSchema>;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function daysBetweenInclusive(start: string, end: string): number {
  return Math.round((new Date(`${end}T00:00:00Z`).getTime() - new Date(`${start}T00:00:00Z`).getTime()) / 86_400_000) + 1;
}

/**
 * Merge the LLM's extracted update into the existing requirements and derive
 * endDate/durationDays consistently. Non-null values in the update win.
 */
export function mergeRequirements(
  previous: TripRequirements,
  update: Extraction['requirements'],
  opts: { reset: boolean; defaultCurrency: string },
): { requirements: TripRequirements; assumptions: string[] } {
  const base: TripRequirements = opts.reset ? {} : { ...previous };
  const assumptions: string[] = [];

  for (const [key, value] of Object.entries(update) as [keyof TripRequirements, unknown][]) {
    if (value === null || value === undefined) continue;
    if (Array.isArray(value) && value.length === 0) continue;
    (base as Record<string, unknown>)[key] = value;
  }

  // Sanitise formats
  for (const k of ['startDate', 'endDate'] as const) {
    if (base[k] && !DATE_RE.test(base[k]!)) base[k] = null;
  }
  for (const k of ['originIata', 'destinationIata'] as const) {
    if (base[k]) base[k] = /^[A-Za-z]{3}$/.test(base[k]!) ? base[k]!.toUpperCase() : null;
  }

  // Keep dates and duration consistent. Whichever the user changed this turn wins.
  if (base.startDate) {
    if (update.durationDays && !update.endDate) {
      base.endDate = addDays(base.startDate, update.durationDays - 1);
    } else if (base.endDate) {
      base.durationDays = daysBetweenInclusive(base.startDate, base.endDate);
    } else if (base.durationDays) {
      base.endDate = addDays(base.startDate, base.durationDays - 1);
    }
  }

  if (!base.currency) base.currency = opts.defaultCurrency;
  if (!base.travellers) {
    base.travellers = 1;
    assumptions.push('Assumed 1 traveller (tell me if more people are coming).');
  }
  return { requirements: base, assumptions };
}

/** Fields the agent must have before it can plan. */
export function findMissingFields(req: TripRequirements, today: string): string[] {
  const missing: string[] = [];
  if (!req.origin) missing.push('departure city');
  if (!req.destination) missing.push('destination');
  if (!req.startDate) missing.push('departure date');
  else if (req.startDate < today) missing.push('a departure date in the future');
  if (!req.endDate && !req.durationDays) missing.push('trip length or return date');
  if (req.startDate && req.endDate && req.endDate < req.startDate) missing.push('a return date after the departure date');
  if (!req.budget) missing.push('total budget');
  return missing;
}
