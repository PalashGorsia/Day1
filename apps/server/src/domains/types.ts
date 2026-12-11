import type { z } from 'zod';

export type Slots = Record<string, unknown>;

export interface ValidationContext {
  /** Today's date in the business timezone, YYYY-MM-DD. */
  today: string;
}

export interface FieldSpec {
  key: string;
  label: string;
  /** Validates and normalizes the raw value (e.g. phone -> E.164). */
  schema: z.ZodTypeAny;
  /** Extra context-dependent check; return an error message to reject. */
  check?: (value: unknown, ctx: ValidationContext, slots: Slots) => string | undefined;
  required: boolean | ((slots: Slots) => boolean);
  /** Canonical question hint the model can rephrase naturally. */
  ask: string;
  /** Lower number = asked earlier. */
  priority: number;
  /** Fields sharing a group are asked together in one question. */
  group?: string;
  /** Masked in logs, traces and prompts. */
  sensitive?: boolean;
  /** Changing this value invalidates a previous availability check. */
  affectsAvailability?: boolean;
}

export type DomainId = 'clinic' | 'florist';

export interface DomainDefinition {
  id: DomainId;
  version: string;
  description: string;
  /** Example user phrasings; used by the router prompt. */
  examples: string[];
  fields: FieldSpec[];
  /** Hard rules injected into the system prompt. */
  policies: string[];
  summarize(slots: Slots): string;
}
