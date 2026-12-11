import { BackendError } from "../core/errors.ts";
import type { Log } from "./shopify.mock.ts";

/**
 * Shaped like Cal.com's v2 API — which, unlike Shopify, has a real
 * reservation primitive with a TTL. That asymmetry is the whole point.
 */

export interface CalSlot {
  id: string;
  start: string;
  provider: string;
  eventTypeId: number;
  durationMinutes: number;
  booked: boolean;
}

export interface Reservation {
  uid: string;
  slotId: string;
  expiresAt: number;
}

export interface CalBooking {
  uid: string;
  slotId: string;
  startsAt: string;
  provider: string;
  attendee: { name: string; dob: string };
  status: "accepted" | "cancelled";
}

const EVENT_TYPES: Record<string, { id: number; minutes: number }> = {
  "new patient": { id: 31, minutes: 40 },
  "follow-up": { id: 32, minutes: 15 },
  "follow up": { id: 32, minutes: 15 },
  annual: { id: 33, minutes: 30 },
  consult: { id: 34, minutes: 20 },
};

export class MockCalcom {
  private log: Log;
  private slots: CalSlot[] = [
    { id: "slot_a1", start: "2026-12-16T09:20:00Z", provider: "Dr. Okafor", eventTypeId: 32, durationMinutes: 15, booked: false },
    { id: "slot_a2", start: "2026-12-16T11:00:00Z", provider: "Dr. Reyes", eventTypeId: 32, durationMinutes: 15, booked: false },
    { id: "slot_a3", start: "2026-12-16T15:40:00Z", provider: "Dr. Okafor", eventTypeId: 32, durationMinutes: 15, booked: false },
    { id: "slot_b1", start: "2026-12-17T10:00:00Z", provider: "Dr. Okafor", eventTypeId: 32, durationMinutes: 15, booked: false },
    { id: "slot_b2", start: "2026-12-17T14:30:00Z", provider: "Dr. Reyes", eventTypeId: 32, durationMinutes: 15, booked: false },
  ];
  private reservations = new Map<string, Reservation>();
  private idem = new Map<string, string>();
  bookings: CalBooking[] = [];

  constructor(log: Log) {
    this.log = log;
  }

  eventTypeFor(visitType: string): { id: number; minutes: number } {
    const key = Object.keys(EVENT_TYPES).find((k) =>
      visitType.toLowerCase().includes(k),
    );
    return EVENT_TYPES[key ?? "consult"];
  }

  getSlots(eventTypeId: number, fromDate: string): CalSlot[] {
    this.log(
      `    [cal.com] GET /v2/slots?eventTypeId=${eventTypeId}&start=${fromDate}`,
    );
    const free = this.slots.filter(
      (s) => !s.booked && s.start.slice(0, 10) >= fromDate && !this.isReserved(s.id),
    );
    return free.slice(0, 3);
  }

  private isReserved(slotId: string): boolean {
    for (const r of this.reservations.values()) {
      if (r.slotId === slotId && r.expiresAt > Date.now()) return true;
    }
    return false;
  }

  createReservation(slotId: string, ttlSeconds: number): Reservation {
    const slot = this.slots.find((s) => s.id === slotId);
    if (!slot || slot.booked) throw new BackendError(409, "slot_not_available");
    if (this.isReserved(slotId)) throw new BackendError(409, "slot_reserved");
    const r: Reservation = {
      uid: `res_${Math.random().toString(36).slice(2, 8)}`,
      slotId,
      expiresAt: Date.now() + ttlSeconds * 1000,
    };
    this.reservations.set(r.uid, r);
    this.log(`    [cal.com] POST /v2/slots/reservations -> ${r.uid} (ttl ${ttlSeconds}s)`);
    return r;
  }

  /** chaos: make a live reservation lapse so confirm hits reservation_expired */
  expireReservation(uid: string): boolean {
    const r = this.reservations.get(uid);
    if (!r) return false;
    r.expiresAt = Date.now() - 1;
    this.log(`    [cal.com] (reservation ${uid} has lapsed)`);
    return true;
  }

  deleteReservation(uid: string): void {
    this.reservations.delete(uid);
    this.log(`    [cal.com] DELETE /v2/slots/reservations/${uid} -> 204`);
  }

  createBooking(
    reservationUid: string,
    attendee: { name: string; dob: string },
    idempotencyKey: string,
  ): CalBooking {
    const seen = this.idem.get(idempotencyKey);
    if (seen) {
      this.log(`    [cal.com] POST /v2/bookings (replayed key) -> ${seen}`);
      return this.bookings.find((b) => b.uid === seen)!;
    }

    const r = this.reservations.get(reservationUid);
    if (!r) throw new BackendError(410, "reservation_expired");
    if (r.expiresAt <= Date.now()) throw new BackendError(410, "reservation_expired");

    const slot = this.slots.find((s) => s.id === r.slotId)!;
    slot.booked = true;
    this.reservations.delete(reservationUid);

    const b: CalBooking = {
      uid: `bk_${Math.random().toString(36).slice(2, 8)}`,
      slotId: slot.id,
      startsAt: slot.start,
      provider: slot.provider,
      attendee,
      status: "accepted",
    };
    this.bookings.push(b);
    this.idem.set(idempotencyKey, b.uid);
    this.log(`    [cal.com] POST /v2/bookings -> 201 ${b.uid}`);
    return b;
  }

  rescheduleBooking(uid: string, newSlotId: string): CalBooking {
    const b = this.bookings.find((x) => x.uid === uid);
    if (!b) throw new BackendError(404, "booking_not_found");
    const old = this.slots.find((s) => s.id === b.slotId)!;
    const next = this.slots.find((s) => s.id === newSlotId)!;
    old.booked = false;
    next.booked = true;
    b.slotId = next.id;
    b.startsAt = next.start;
    b.provider = next.provider;
    this.log(`    [cal.com] PATCH /v2/bookings/${uid}/reschedule -> 200`);
    return b;
  }

  cancelBooking(uid: string): void {
    const b = this.bookings.find((x) => x.uid === uid);
    if (b) {
      b.status = "cancelled";
      const s = this.slots.find((x) => x.id === b.slotId);
      if (s) s.booked = false;
    }
    this.log(`    [cal.com] POST /v2/bookings/${uid}/cancel -> 200`);
  }

  findSlot(id: string): CalSlot | undefined {
    return this.slots.find((s) => s.id === id);
  }
}
