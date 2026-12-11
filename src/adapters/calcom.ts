import type { Booking, BookingBackend, Changes, Constraints, Hold, Option } from "../core/contract.ts";
import { BackendError, HoldExpired, SlotTaken } from "../core/errors.ts";
import type { MockCalcom } from "../mocks/calcom.mock.ts";

/**
 * The easy adapter — Cal.com has a real reservation with a TTL, so `hold` maps
 * straight through and the config can set holdOnPresent: true.
 */
export class CalcomAdapter implements BookingBackend {
  readonly name = "Cal.com (native hold)";
  private api: MockCalcom;

  constructor(api: MockCalcom) {
    this.api = api;
  }

  async searchAvailability(c: Constraints): Promise<Option[]> {
    const et = this.api.eventTypeFor(c.visit_type ?? "consult");
    const slots = this.api.getSlots(et.id, c.preferred_date ?? "");
    return slots.map((s) => {
      const d = new Date(s.start);
      const when = d.toUTCString().replace(":00 GMT", "").replace(",", "");
      return {
        id: s.id,
        label: `${when} — ${s.provider} (${s.durationMinutes} min)`,
        meta: { start: s.start, provider: s.provider },
      };
    });
  }

  async hold(option: Option, ttlSeconds: number): Promise<Hold> {
    try {
      const r = this.api.createReservation(option.id, ttlSeconds);
      return { id: r.uid, optionId: option.id, expiresAt: r.expiresAt, synthesized: false };
    } catch (e) {
      if (e instanceof BackendError && e.status === 409) throw new SlotTaken(e.message);
      throw e;
    }
  }

  async releaseHold(holdId: string): Promise<void> {
    this.api.deleteReservation(holdId);
  }

  async confirm(
    holdId: string,
    payload: Record<string, string>,
    idempotencyKey: string,
  ): Promise<Booking> {
    try {
      const b = this.api.createBooking(
        holdId,
        { name: payload.patient_name, dob: payload.patient_dob },
        idempotencyKey,
      );
      return {
        id: b.uid,
        reference: b.uid.toUpperCase(),
        details: {
          startsAt: b.startsAt,
          provider: b.provider,
          when: new Date(b.startsAt).toUTCString().replace(":00 GMT", ""),
          patient: b.attendee.name,
        },
      };
    } catch (e) {
      if (e instanceof BackendError && e.status === 410) throw new HoldExpired(e.message);
      if (e instanceof BackendError && e.status === 409) throw new SlotTaken(e.message);
      throw e;
    }
  }

  async modify(bookingId: string, changes: Changes): Promise<Booking> {
    const b = this.api.rescheduleBooking(bookingId, changes.optionId!);
    return {
      id: b.uid,
      reference: b.uid.toUpperCase(),
      details: {
        startsAt: b.startsAt,
        provider: b.provider,
        when: new Date(b.startsAt).toUTCString().replace(":00 GMT", ""),
        patient: b.attendee.name,
      },
    };
  }

  async cancel(bookingId: string): Promise<void> {
    this.api.cancelBooking(bookingId);
  }
}
