import { z } from 'zod';
import type { ValidationContext } from './types.js';

/** Accepts 10-digit local numbers (assumes +91) or international numbers; outputs E.164. */
export const phoneSchema = z
  .string()
  .transform((raw) => raw.replace(/[\s\-().]/g, ''))
  .pipe(
    z
      .string()
      .regex(/^(\+?\d{10,15})$/, 'Phone number must have 10 to 15 digits')
      .transform((p) => {
        if (p.startsWith('+')) return p;
        if (p.length === 10) return `+91${p}`;
        return `+${p}`;
      }),
  );

export const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be in YYYY-MM-DD format')
  .refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)), 'Not a valid calendar date');

export const timeSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Time must be 24h HH:MM');

export const nameSchema = z.string().trim().min(2, 'Name is too short').max(80);

export const notInPast = (value: unknown, ctx: ValidationContext): string | undefined =>
  typeof value === 'string' && value < ctx.today ? `Date ${value} is in the past` : undefined;
