import { policyFor } from './occasions.js';
import { type Arrangement, type DeliveryLocation, type OrderDraft, dollars, parseLocal } from './types.js';

export const TAX_RATE = 0.08;
export const RUSH_FEE_CENTS = 2_000;
export const STANDARD_DELIVERY_CENTS = 1_500;
export const WEDDING_SETUP_CENTS = 15_000;
export const RECURRING_DISCOUNT = 0.1;

export interface QuoteLine {
  label: string;
  cents: number;
}

export interface Quote {
  lines: QuoteLine[];
  subtotalCents: number;
  taxCents: number;
  totalCents: number;
  dueNowCents: number;
  dueNowLabel: string;
  notes: string[];
}

/** Itemised price. This is the only source of prices: agents must never invent them. */
export function quote(
  order: OrderDraft,
  arrangements: Map<string, Arrangement>,
  location: DeliveryLocation | null,
  now: Date,
): Quote {
  const policy = policyFor(order.occasion);
  const lines: QuoteLine[] = [];
  const notes: string[] = [];

  for (const it of order.items) {
    const arr = arrangements.get(it.arrangementId);
    if (!arr) throw new Error(`Unknown arrangement "${it.arrangementId}"`);
    lines.push({ label: `${it.quantity} x ${arr.name} @ ${dollars(arr.priceCents)}`, cents: arr.priceCents * it.quantity });
  }

  if (order.recurringWeekly && order.occasion === 'corporate') {
    const itemsTotal = lines.reduce((s, l) => s + l.cents, 0);
    lines.push({ label: 'Weekly standing-order discount (10%)', cents: -Math.round(itemsTotal * RECURRING_DISCOUNT) });
    notes.push('Price shown is per weekly delivery.');
  }

  if (order.occasion === 'wedding' && location?.type === 'venue') {
    lines.push({ label: 'Venue delivery, setup and breakdown', cents: WEDDING_SETUP_CENTS });
  } else {
    lines.push({ label: 'Delivery', cents: STANDARD_DELIVERY_CENTS });
  }

  const hoursAhead = (parseLocal(order.deliveryDateTime).getTime() - now.getTime()) / 3_600_000;
  if (hoursAhead >= 0 && hoursAhead < 24) {
    if (policy.rushFeeApplies) {
      lines.push({ label: 'Rush fee (delivery within 24h)', cents: RUSH_FEE_CENTS });
    } else if (policy.family === 'sympathy') {
      notes.push('No rush fee: we never charge rush fees for funeral or sympathy orders.');
    }
  }

  const subtotalCents = lines.reduce((s, l) => s + l.cents, 0);
  const taxCents = Math.round(subtotalCents * TAX_RATE);
  const totalCents = subtotalCents + taxCents;

  let dueNowCents: number;
  let dueNowLabel: string;
  if (policy.depositRate >= 1) {
    dueNowCents = totalCents;
    dueNowLabel = 'Paid in full at booking';
  } else if (policy.depositRate === 0) {
    dueNowCents = 0;
    dueNowLabel = 'Invoiced (net 30)';
  } else {
    dueNowCents = Math.round(totalCents * policy.depositRate);
    dueNowLabel = `${Math.round(policy.depositRate * 100)}% deposit now, balance 14 days before the wedding`;
  }

  return { lines, subtotalCents, taxCents, totalCents, dueNowCents, dueNowLabel, notes };
}

export function formatQuote(q: Quote): string {
  const rows = q.lines.map((l) => `  ${l.label.padEnd(52)} ${dollars(l.cents).padStart(10)}`);
  rows.push(`  ${'Subtotal'.padEnd(52)} ${dollars(q.subtotalCents).padStart(10)}`);
  rows.push(`  ${`Tax (${TAX_RATE * 100}%)`.padEnd(52)} ${dollars(q.taxCents).padStart(10)}`);
  rows.push(`  ${'TOTAL'.padEnd(52)} ${dollars(q.totalCents).padStart(10)}`);
  rows.push(`  ${q.dueNowLabel.padEnd(52)} ${dollars(q.dueNowCents).padStart(10)}`);
  for (const n of q.notes) rows.push(`  * ${n}`);
  return rows.join('\n');
}
