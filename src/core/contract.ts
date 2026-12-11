/**
 * The booking contract. Every vertical implements exactly these five verbs.
 * Nothing in here knows about flowers or clinics.
 */

export type Constraints = Record<string, string>;

export interface Option {
  id: string;
  label: string;
  meta?: Record<string, unknown>;
}

export interface Hold {
  id: string;
  optionId: string;
  expiresAt: number;
  /** true when the backend has no native reservation and the adapter faked one */
  synthesized: boolean;
}

export interface Booking {
  id: string;
  reference: string;
  details: Record<string, unknown>;
}

export interface Changes {
  optionId?: string;
  fields?: Record<string, string>;
}

export type ModifyVerdict = { allowed: true } | { allowed: false; reason: string };

export interface BookingBackend {
  readonly name: string;
  searchAvailability(c: Constraints): Promise<Option[]>;
  hold(option: Option, ttlSeconds: number): Promise<Hold>;
  confirm(
    holdId: string,
    payload: Record<string, string>,
    idempotencyKey: string,
  ): Promise<Booking>;
  releaseHold(holdId: string): Promise<void>;
  modify(bookingId: string, changes: Changes): Promise<Booking>;
  cancel(bookingId: string, reason?: string): Promise<void>;
}

/* ---------- vertical configuration ---------- */

export type SlotPhase = "search" | "confirm";

export interface SlotDef {
  name: string;
  phase: SlotPhase;
  ask: string;
  validate: string;
  patterns?: string[];
  describe?: string;
}

export interface VerticalConfig {
  id: string;
  displayName: string;
  accent?: string;
  samples?: string[];
  promptTemplate?: string;
  persona: string;
  tone: string;
  resource: string;
  holdTtlSeconds: number;
  /**
   * True when the backend can reserve every option we show, so the agent never
   * names a slot it has not secured. False when the backend has no native
   * reservation and the adapter can only fake one at selection time.
   */
  holdOnPresent: boolean;
  policy: {
    modifyWindowHours: number;
    requiresIdentityVerification: boolean;
    notes: string[];
  };
  copy: {
    greeting: string;
    optionsHeader: string;
    holdNotice: string;
    confirmed: string;
    slotLost: string;
    noAvailability: string;
  };
  slots: SlotDef[];
}
