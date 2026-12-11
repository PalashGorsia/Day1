export type Validator = (value: string) => { ok: true } | { ok: false; why: string };

const DELIVERY_ZONES = ["sw1", "sw3", "w1", "nw1", "ec2"];

export const validators: Record<string, Validator> = {
  nonEmpty: (v) =>
    v.trim().length > 1 ? { ok: true } : { ok: false, why: "that looks empty" },

  date: (v) =>
    /\d{4}-\d{2}-\d{2}/.test(v)
      ? { ok: true }
      : { ok: false, why: "I need a date like 2026-12-18" },

  inDeliveryZone: (v) => {
    const hit = DELIVERY_ZONES.some((z) => v.toLowerCase().includes(z));
    return hit
      ? { ok: true }
      : { ok: false, why: `we only deliver to ${DELIVERY_ZONES.join(", ").toUpperCase()}` };
  },

  paymentToken: (v) =>
    /^tok_[a-z0-9]+$/i.test(v.trim())
      ? { ok: true }
      : { ok: false, why: "that is not a valid payment token" },

  dob: (v) =>
    /\d{4}-\d{2}-\d{2}/.test(v)
      ? { ok: true }
      : { ok: false, why: "I need a date of birth like 1984-03-02" },

  visitType: (v) =>
    /follow[- ]?up|new patient|annual|consult/i.test(v)
      ? { ok: true }
      : { ok: false, why: "I can book a new patient, follow-up, or annual visit" },
};

export function validate(name: string, value: string) {
  const fn = validators[name];
  if (!fn) throw new Error(`unknown validator: ${name}`);
  return fn(value);
}
