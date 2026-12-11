/**
 * Service layer: the only code that turns an order into findings, prices and database rows.
 * Tools are thin wrappers around these functions, and the CLI uses previewOrder() to show
 * the customer exactly what they are approving.
 */
import type { FloristContext } from '../context.js';
import { policyFor, type Occasion } from '../domain/occasions.js';
import { cancellationPolicy, hasBlockers, substitutesFor, validateOrder, type CancellationDecision } from '../domain/policy.js';
import { formatQuote, quote, type Quote } from '../domain/pricing.js';
import {
  type Arrangement,
  type Booking,
  type Finding,
  type Flower,
  type OrderDraft,
  type OrderItem,
  type PolicyEnv,
  dollars,
  parseLocal,
} from '../domain/types.js';

/** Weddings above this total are offered a free design consultation. */
export const WEDDING_CONSULTATION_CENTS = 500_000;

export function policyEnv(ctx: FloristContext, order: OrderDraft, excludeBookingId?: string): PolicyEnv {
  const { repo } = ctx;
  return {
    now: ctx.now(),
    arrangements: repo.arrangements(),
    flowers: repo.flowers(),
    location: repo.location(order.locationId),
    customer: ctx.customer,
    weddingsBookedThatDay: order.occasion === 'wedding' ? repo.countActiveWeddingsOn(order.deliveryDateTime.slice(0, 10), excludeBookingId) : 0,
    deliveriesInSlot: repo.countDeliveriesInWindow(order.deliveryDateTime, excludeBookingId),
  };
}

export function validate(ctx: FloristContext, order: OrderDraft, excludeBookingId?: string): Finding[] {
  const findings = validateOrder(order, policyEnv(ctx, order, excludeBookingId));
  if (order.locationId && !ctx.repo.location(order.locationId)) {
    findings.unshift({ severity: 'block', code: 'UNKNOWN_LOCATION', message: `Unknown location id "${order.locationId}". Use find_delivery_location.` });
  }
  ctx.lastFindings = findings;
  return findings;
}

export function priceOrder(ctx: FloristContext, order: OrderDraft): Quote {
  const q = quote(order, ctx.repo.arrangements(), ctx.repo.location(order.locationId), ctx.now());
  if (order.occasion === 'wedding' && q.totalCents >= WEDDING_CONSULTATION_CENTS) {
    q.notes.push('This wedding qualifies for a free design consultation with our lead florist.');
  }
  return q;
}

export interface OrderPreview {
  findings: Finding[];
  quote: Quote | null;
  text: string;
}

/** Human-readable summary of an order: what the customer sees before confirming. */
export function previewOrder(ctx: FloristContext, order: OrderDraft, excludeBookingId?: string): OrderPreview {
  const findings = validate(ctx, order, excludeBookingId);
  let q: Quote | null = null;
  try {
    q = priceOrder(ctx, order);
  } catch {
    /* unknown item: already reported as a finding */
  }
  const arrangements = ctx.repo.arrangements();
  const loc = ctx.repo.location(order.locationId);
  const lines = [
    `Occasion:  ${policyFor(order.occasion).label}`,
    `Deliver:   ${order.deliveryDateTime.replace('T', ' ')}${order.eventDateTime ? `   (event at ${order.eventDateTime.replace('T', ' ')})` : ''}`,
    `To:        ${loc ? `${loc.name}, ${loc.address}` : order.address ?? '(no address)'}${order.ward ? `, ${order.ward}` : ''}`,
  ];
  if (order.recipientName) lines.push(`Recipient: ${order.recipientName}`);
  lines.push('Items:');
  for (const it of order.items) lines.push(`  - ${it.quantity} x ${arrangements.get(it.arrangementId)?.name ?? it.arrangementId}`);
  if (order.cardMessage) lines.push(`Card:      "${order.cardMessage}"`);
  if (order.specialInstructions) lines.push(`Notes:     ${order.specialInstructions}`);
  if (order.recurringWeekly) lines.push('Repeats:   every week');
  if (q) lines.push('', formatQuote(q));
  const visible = findings.filter((f) => f.severity !== 'info');
  if (visible.length) {
    lines.push('', 'Please note:');
    for (const f of visible) lines.push(`  [${f.severity}] ${f.message}`);
  }
  return { findings, quote: q, text: lines.join('\n') };
}

// ------------------------------------------------------------------------------------------
// Bookings
// ------------------------------------------------------------------------------------------

export type ServiceResult<T> = { ok: true; value: T; message: string } | { ok: false; message: string; findings?: Finding[] };

function unacknowledgedWarnings(findings: Finding[], acknowledged: string[]): Finding[] {
  return findings.filter((f) => f.severity === 'warn' && !acknowledged.includes(f.code));
}

function refuseIfInvalid(findings: Finding[], acknowledged: string[]): { ok: false; message: string; findings: Finding[] } | null {
  if (hasBlockers(findings)) {
    return { ok: false, message: 'Not booked: the order breaks shop policy. Explain the issues and offer the suggested alternatives.', findings: findings.filter((f) => f.severity === 'block') };
  }
  const open = unacknowledgedWarnings(findings, acknowledged);
  if (open.length) {
    return {
      ok: false,
      message: `Not booked: these warnings must be raised with the customer first, then passed in acknowledgedWarningCodes once they confirm: ${open.map((f) => f.code).join(', ')}.`,
      findings: open,
    };
  }
  return null;
}

export function book(ctx: FloristContext, order: OrderDraft, acknowledgedWarningCodes: string[]): ServiceResult<Booking> {
  if (!ctx.customer) return { ok: false, message: 'Not booked: identify the customer first with get_customer_profile or register_customer.' };
  const findings = validate(ctx, order);
  const refusal = refuseIfInvalid(findings, acknowledgedWarningCodes);
  if (refusal) return refusal;
  const q = priceOrder(ctx, order);
  const booking = ctx.repo.insertBooking(ctx.customer.id, order, q.totalCents, q.dueNowCents, ctx.now());
  return {
    ok: true,
    value: booking,
    message: `Booked ${booking.id}. Total ${dollars(q.totalCents)}; ${q.dueNowLabel.toLowerCase()}: ${dollars(q.dueNowCents)}.`,
  };
}

/** A booking the current customer is allowed to see or change. */
export function ownedBooking(ctx: FloristContext, bookingId: string): ServiceResult<Booking> {
  if (!ctx.customer) return { ok: false, message: 'Identify the customer first (get_customer_profile) before looking up bookings.' };
  const b = ctx.repo.booking(bookingId);
  // Same answer for "missing" and "someone else's", so booking ids cannot be probed.
  if (!b || b.customerId !== ctx.customer.id) return { ok: false, message: `No booking ${bookingId} found for ${ctx.customer.name}.` };
  return { ok: true, value: b, message: 'found' };
}

export function modify(ctx: FloristContext, bookingId: string, order: OrderDraft, acknowledgedWarningCodes: string[]): ServiceResult<Booking> {
  const owned = ownedBooking(ctx, bookingId);
  if (!owned.ok) return owned;
  const existing = owned.value;
  if (existing.status === 'cancelled' || existing.status === 'dispatched' || existing.status === 'delivered') {
    return { ok: false, message: `Booking ${existing.id} is ${existing.status} and can no longer be changed.` };
  }
  if (order.occasion !== existing.occasion) {
    return { ok: false, message: 'The occasion of a booking cannot be changed. Cancel it and create a new booking instead.' };
  }
  const findings = validate(ctx, order, existing.id);
  const refusal = refuseIfInvalid(findings, acknowledgedWarningCodes);
  if (refusal) return refusal;
  const q = priceOrder(ctx, order);
  // Deposits already paid stay paid; the amount due now is recomputed on the new total.
  ctx.repo.updateBookingOrder(existing.id, order, q.totalCents, Math.max(q.dueNowCents, existing.dueNowCents));
  const updated = ctx.repo.booking(existing.id)!;
  const diff = q.totalCents - existing.totalCents;
  return {
    ok: true,
    value: updated,
    message: `Updated ${existing.id}. New total ${dollars(q.totalCents)} (${diff >= 0 ? '+' : '-'}${dollars(Math.abs(diff))}).`,
  };
}

export function cancellationPreview(ctx: FloristContext, bookingId: string): ServiceResult<CancellationDecision & { booking: Booking }> {
  const owned = ownedBooking(ctx, bookingId);
  if (!owned.ok) return owned;
  const decision = cancellationPolicy(owned.value, ctx.now());
  return { ok: true, value: { ...decision, booking: owned.value }, message: decision.reason };
}

export function cancel(ctx: FloristContext, bookingId: string): ServiceResult<CancellationDecision> {
  const preview = cancellationPreview(ctx, bookingId);
  if (!preview.ok) return preview;
  const { booking, ...decision } = preview.value;
  if (!decision.allowed) return { ok: false, message: `Cannot cancel: ${decision.reason}` };
  ctx.repo.setBookingStatus(booking.id, 'cancelled');
  return { ok: true, value: decision, message: `Cancelled ${booking.id}. ${decision.reason} Refund: ${dollars(decision.refundCents)}.` };
}

// ------------------------------------------------------------------------------------------
// Catalog & availability
// ------------------------------------------------------------------------------------------

export interface CatalogQuery {
  occasion: Occasion;
  maxPriceDollars: number | null;
  colors: string[] | null;
  category: 'arrangement' | 'addon' | null;
  deliveryDate: string | null;
}

export interface CatalogEntry {
  id: string;
  name: string;
  description: string;
  category: string;
  price: string;
  colors: string[];
  flowers: string[];
  notes: string[];
}

/** Catalog filtered by the occasion policy and annotated for this customer and date. */
export function searchCatalog(ctx: FloristContext, q: CatalogQuery): CatalogEntry[] {
  const policy = policyFor(q.occasion);
  const flowers = ctx.repo.flowers();
  const month = q.deliveryDate ? parseLocal(`${q.deliveryDate.slice(0, 10)}T12:00`).getMonth() + 1 : null;
  const pets = ctx.customer?.pets ?? [];
  const allergies = ctx.customer?.allergies ?? [];
  const wanted = (q.colors ?? []).map((c) => c.toLowerCase());

  return [...ctx.repo.arrangements().values()]
    .filter((a) => a.occasions.includes(q.occasion) || a.occasions.includes('*'))
    .filter((a) => !a.tags.some((t) => policy.forbiddenTags.includes(t)))
    .filter((a) => !q.category || a.category === q.category)
    .filter((a) => q.maxPriceDollars == null || a.priceCents <= q.maxPriceDollars * 100)
    .filter((a) => wanted.length === 0 || a.category === 'addon' || a.colors.some((c) => wanted.includes(c)))
    .map((a) => {
      const fl = a.flowerIds.map((id) => flowers.get(id)).filter((f): f is Flower => !!f);
      const notes: string[] = [];
      const discouraged = a.tags.filter((t) => policy.discouragedTags.includes(t));
      if (discouraged.length) notes.push(`usually not chosen for this occasion (${discouraged.join(', ')})`);
      if (a.tags.includes('family_only')) notes.push('traditionally ordered by immediate family');
      for (const pet of pets) {
        const toxic = fl.filter((f) => f.toxicTo.includes(pet));
        if (toxic.length) notes.push(`NOT SAFE: contains ${toxic.map((f) => f.name).join(', ')} (toxic to ${pet}s)`);
      }
      if (allergies.includes('pollen') && fl.some((f) => f.heavyPollen)) notes.push('heavy pollen (customer has a pollen allergy)');
      if (month) {
        const out = fl.filter((f) => !f.seasonMonths.includes(month));
        if (out.length) notes.push(`out of season that month: ${out.map((f) => f.name).join(', ')}`);
      }
      if (fl.some((f) => f.strongScent)) notes.push('strongly scented');
      return {
        id: a.id,
        name: a.name,
        description: a.description,
        category: a.category,
        price: dollars(a.priceCents),
        colors: a.colors,
        flowers: fl.map((f) => f.name),
        notes,
      };
    })
    .sort((x, y) => Number(x.notes.some((n) => n.startsWith('NOT SAFE') || n.startsWith('out of season'))) - Number(y.notes.some((n) => n.startsWith('NOT SAFE') || n.startsWith('out of season'))));
}

export interface AvailabilityReport {
  deliveryDateTime: string;
  items: { arrangementId: string; name: string; available: boolean; issues: string[]; substitutes: string[] }[];
  deliveryWindowLoad: string;
  weddingsThatDay?: string;
}

export function checkAvailability(ctx: FloristContext, items: OrderItem[], deliveryDateTime: string): AvailabilityReport {
  const arrangements = ctx.repo.arrangements();
  const flowers = ctx.repo.flowers();
  const month = parseLocal(deliveryDateTime).getMonth() + 1;
  const env = { now: ctx.now(), arrangements, flowers, location: null, customer: ctx.customer, weddingsBookedThatDay: 0 } satisfies PolicyEnv;

  const report: AvailabilityReport = {
    deliveryDateTime,
    items: items.map((it) => {
      const a: Arrangement | undefined = arrangements.get(it.arrangementId);
      if (!a) return { arrangementId: it.arrangementId, name: '?', available: false, issues: ['unknown arrangement id'], substitutes: [] };
      const out = a.flowerIds.map((id) => flowers.get(id)).filter((f): f is Flower => !!f && !f.seasonMonths.includes(month));
      return {
        arrangementId: a.id,
        name: a.name,
        available: out.length === 0,
        issues: out.map((f) => `${f.name} is out of season`),
        substitutes: [...new Set(out.flatMap((f) => substitutesFor(f, month, env)))],
      };
    }),
    deliveryWindowLoad: `${ctx.repo.countDeliveriesInWindow(deliveryDateTime)} of 6 delivery slots taken in that 2-hour window`,
  };
  const weddings = ctx.repo.countActiveWeddingsOn(deliveryDateTime.slice(0, 10));
  if (weddings > 0) report.weddingsThatDay = `${weddings} of ${policyFor('wedding').maxPerDay} wedding slots taken that day`;
  return report;
}
