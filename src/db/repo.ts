import { randomUUID } from 'node:crypto';
import type { DB } from './client.js';
import type { Arrangement, Booking, Customer, DeliveryLocation, Flower, LocationType, OrderDraft } from '../domain/types.js';

const j = <T>(s: string): T => JSON.parse(s) as T;

type Row = Record<string, any>;

const toFlower = (r: Row): Flower => ({
  id: r.id, name: r.name, colors: j(r.colors), seasonMonths: j(r.season_months), toxicTo: j(r.toxic_to),
  strongScent: !!r.strong_scent, heavyPollen: !!r.heavy_pollen,
});
const toArrangement = (r: Row): Arrangement => ({
  id: r.id, name: r.name, description: r.description, category: r.category, occasions: j(r.occasions),
  tags: j(r.tags), colors: j(r.colors), flowerIds: j(r.flower_ids), priceCents: r.price_cents,
});
const toLocation = (r: Row): DeliveryLocation => ({
  id: r.id, name: r.name, type: r.type, address: r.address, openHour: r.open_hour, closeHour: r.close_hour, rules: j(r.rules),
});
const toCustomer = (r: Row): Customer => ({
  id: r.id, name: r.name, phone: r.phone, email: r.email, pets: j(r.pets), allergies: j(r.allergies), preferences: r.preferences,
});
const toBooking = (r: Row): Booking => ({
  id: r.id, customerId: r.customer_id, occasion: r.occasion, status: r.status, order: j(r.order_json),
  totalCents: r.total_cents, dueNowCents: r.due_now_cents, createdAt: r.created_at,
});

export class Repo {
  constructor(readonly db: DB) {}

  flowers(): Map<string, Flower> {
    return new Map((this.db.prepare('SELECT * FROM flowers').all() as Row[]).map((r) => [r.id, toFlower(r)]));
  }

  arrangements(): Map<string, Arrangement> {
    return new Map((this.db.prepare('SELECT * FROM arrangements').all() as Row[]).map((r) => [r.id, toArrangement(r)]));
  }

  location(id: string | null): DeliveryLocation | null {
    if (!id) return null;
    const r = this.db.prepare('SELECT * FROM delivery_locations WHERE id = ?').get(id) as Row | undefined;
    return r ? toLocation(r) : null;
  }

  findLocations(query: string | null, type: LocationType | null): DeliveryLocation[] {
    const rows = this.db.prepare('SELECT * FROM delivery_locations').all() as Row[];
    const q = (query ?? '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w.length > 2);
    return rows
      .map(toLocation)
      .filter((l) => !type || l.type === type)
      .filter((l) => q.length === 0 || q.some((w) => `${l.name} ${l.address}`.toLowerCase().includes(w)));
  }

  customerByContact(contact: string): Customer | null {
    const c = contact.trim().toLowerCase();
    const r = this.db.prepare('SELECT * FROM customers WHERE phone = ? OR lower(email) = ?').get(c, c) as Row | undefined;
    return r ? toCustomer(r) : null;
  }

  customer(id: string): Customer | null {
    const r = this.db.prepare('SELECT * FROM customers WHERE id = ?').get(id) as Row | undefined;
    return r ? toCustomer(r) : null;
  }

  createCustomer(name: string, phone: string, email: string | null): Customer {
    const id = `CUST-${randomUUID().slice(0, 8).toUpperCase()}`;
    this.db.prepare("INSERT INTO customers (id, name, phone, email, pets, allergies) VALUES (?,?,?,?,'[]','[]')").run(id, name, phone, email);
    return this.customer(id)!;
  }

  updateCustomerNotes(id: string, pets: string[], allergies: string[]): void {
    this.db.prepare('UPDATE customers SET pets = ?, allergies = ? WHERE id = ?').run(JSON.stringify(pets), JSON.stringify(allergies), id);
  }

  countActiveWeddingsOn(date: string, excludeBookingId?: string): number {
    const r = this.db
      .prepare("SELECT COUNT(*) AS n FROM bookings WHERE occasion = 'wedding' AND delivery_date = ? AND status != 'cancelled' AND id != ?")
      .get(date, excludeBookingId ?? '') as { n: number };
    return r.n;
  }

  /** Active deliveries whose time falls in the same 2-hour window (e.g. 10:00-11:59). */
  countDeliveriesInWindow(deliveryDateTime: string, excludeBookingId?: string): number {
    const date = deliveryDateTime.slice(0, 10);
    const slot = Math.floor(Number(deliveryDateTime.slice(11, 13)) / 2);
    const rows = this.db
      .prepare("SELECT order_json FROM bookings WHERE delivery_date = ? AND status NOT IN ('cancelled','delivered') AND id != ?")
      .all(date, excludeBookingId ?? '') as Row[];
    return rows.filter((r) => Math.floor(Number(j<OrderDraft>(r.order_json).deliveryDateTime.slice(11, 13)) / 2) === slot).length;
  }

  insertBooking(customerId: string, order: OrderDraft, totalCents: number, dueNowCents: number, now: Date): Booking {
    const id = `BK-${randomUUID().slice(0, 6).toUpperCase()}`;
    const status = order.occasion === 'wedding' ? 'deposit_paid' : 'confirmed';
    this.db
      .prepare('INSERT INTO bookings VALUES (?,?,?,?,?,?,?,?,?)')
      .run(id, customerId, order.occasion, status, JSON.stringify(order), order.deliveryDateTime.slice(0, 10), totalCents, dueNowCents, now.toISOString());
    return this.booking(id)!;
  }

  booking(id: string): Booking | null {
    const r = this.db.prepare('SELECT * FROM bookings WHERE upper(id) = upper(?)').get(id.trim()) as Row | undefined;
    return r ? toBooking(r) : null;
  }

  bookingsForCustomer(customerId: string): Booking[] {
    return (this.db.prepare('SELECT * FROM bookings WHERE customer_id = ? ORDER BY delivery_date').all(customerId) as Row[]).map(toBooking);
  }

  updateBookingOrder(id: string, order: OrderDraft, totalCents: number, dueNowCents: number): void {
    this.db
      .prepare('UPDATE bookings SET order_json = ?, delivery_date = ?, total_cents = ?, due_now_cents = ? WHERE id = ?')
      .run(JSON.stringify(order), order.deliveryDateTime.slice(0, 10), totalCents, dueNowCents, id);
  }

  setBookingStatus(id: string, status: Booking['status']): void {
    this.db.prepare('UPDATE bookings SET status = ? WHERE id = ?').run(status, id);
  }

  insertEscalation(e: { customerId: string | null; bookingId: string | null; occasion: string | null; reason: string; priority: string }, now: Date): number {
    const r = this.db
      .prepare('INSERT INTO escalations (customer_id, booking_id, occasion, reason, priority, created_at) VALUES (?,?,?,?,?,?)')
      .run(e.customerId, e.bookingId, e.occasion, e.reason, e.priority, now.toISOString());
    return Number(r.lastInsertRowid);
  }
}
