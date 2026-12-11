import type { DomainDefinition, FieldSpec, Slots, ValidationContext } from '../domains/types.js';

export interface FieldError {
  field: string;
  message: string;
}

export interface ApplyResult {
  slots: Slots;
  accepted: string[];
  errors: FieldError[];
  /** True if an accepted field changed an availability-relevant value. */
  availabilityInvalidated: boolean;
}

const isEmpty = (v: unknown) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');

/** Validates, normalizes and merges partial updates into the slots. Pure: returns a new object. */
export function applyUpdates(
  domain: DomainDefinition,
  current: Slots,
  updates: Record<string, unknown>,
  ctx: ValidationContext,
): ApplyResult {
  const next: Slots = { ...current };
  const accepted: string[] = [];
  const errors: FieldError[] = [];
  let availabilityInvalidated = false;

  for (const [key, raw] of Object.entries(updates)) {
    const spec = domain.fields.find((f) => f.key === key);
    if (!spec) {
      errors.push({ field: key, message: `Unknown field "${key}" for ${domain.id} bookings` });
      continue;
    }
    if (isEmpty(raw)) continue;

    const parsed = spec.schema.safeParse(raw);
    if (!parsed.success) {
      errors.push({ field: key, message: parsed.error.issues[0]?.message ?? 'Invalid value' });
      continue;
    }
    const checkError = spec.check?.(parsed.data, ctx, next);
    if (checkError) {
      errors.push({ field: key, message: checkError });
      continue;
    }
    if (next[key] !== parsed.data) {
      if (spec.affectsAvailability && next[key] !== undefined) availabilityInvalidated = true;
      next[key] = parsed.data;
    }
    accepted.push(key);
  }
  return { slots: next, accepted, errors, availabilityInvalidated };
}

const isRequired = (f: FieldSpec, slots: Slots) =>
  typeof f.required === 'function' ? f.required(slots) : f.required;

/** Required fields that are still unset, ordered by priority. */
export function missingFields(domain: DomainDefinition, slots: Slots): FieldSpec[] {
  return domain.fields
    .filter((f) => isRequired(f, slots) && isEmpty(slots[f.key]))
    .sort((a, b) => a.priority - b.priority);
}

/** The next question group: all missing fields sharing the first missing field's group. */
export function nextQuestionGroup(missing: FieldSpec[]): FieldSpec[] {
  const first = missing[0];
  if (!first) return [];
  if (!first.group) return [first];
  return missing.filter((f) => f.group === first.group);
}

/** Optional fields not yet provided (the agent may offer them once, never insist). */
export function optionalFieldsLeft(domain: DomainDefinition, slots: Slots): FieldSpec[] {
  return domain.fields
    .filter((f) => !isRequired(f, slots) && isEmpty(slots[f.key]))
    .sort((a, b) => a.priority - b.priority);
}

const mask = (v: unknown) => {
  const s = String(v);
  return s.length <= 4 ? '****' : `${'*'.repeat(s.length - 4)}${s.slice(-4)}`;
};

/** Copy of the slots safe for logs/traces/prompts: sensitive values masked. */
export function redactSlots(domain: DomainDefinition, slots: Slots): Slots {
  const out: Slots = {};
  for (const [k, v] of Object.entries(slots)) {
    const spec = domain.fields.find((f) => f.key === k);
    out[k] = spec?.sensitive ? mask(v) : v;
  }
  return out;
}

/** Fingerprint of the availability-relevant values; if it changes, availability must be re-checked. */
export function availabilityKeyOf(domain: DomainDefinition, slots: Slots): string {
  return JSON.stringify(
    domain.fields.filter((f) => f.affectsAvailability).map((f) => [f.key, slots[f.key] ?? null]),
  );
}
