import { z } from 'zod';
import { OCCASIONS } from './occasions.js';

/** Local date-time string, e.g. "2026-12-12T10:00" (shop's local time). */
export const LocalDateTime = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, 'Use local time format YYYY-MM-DDTHH:mm');

export const OrderItem = z.object({
  arrangementId: z.string().describe('Arrangement id from search_catalog, e.g. "SYM-WREATH-WHITE"'),
  quantity: z.number().int().min(1).max(500),
});
export type OrderItem = z.infer<typeof OrderItem>;

/**
 * The order shape shared by validate_order, get_quote and create_booking.
 * Optional fields are `nullable` (not `optional`) so the schema works with strict tool calling.
 */
export const OrderDraft = z.object({
  occasion: z.enum(OCCASIONS),
  items: z.array(OrderItem).min(1),
  deliveryDateTime: LocalDateTime.describe('When the flowers must arrive (local time)'),
  eventDateTime: LocalDateTime.nullable().describe(
    'Time of the ceremony / funeral service / event, if there is one',
  ),
  locationId: z
    .string()
    .nullable()
    .describe('Delivery location id from find_delivery_location (funeral home, hospital, venue, office)'),
  address: z.string().nullable().describe('Street address when delivering to a private residence'),
  ward: z.string().nullable().describe('Hospital ward/unit, e.g. "ICU", "Maternity"'),
  recipientName: z.string().nullable(),
  cardMessage: z.string().nullable(),
  recurringWeekly: z.boolean().nullable().describe('Corporate standing order delivered weekly'),
  specialInstructions: z.string().nullable(),
});
export type OrderDraft = z.infer<typeof OrderDraft>;

export type Severity = 'block' | 'warn' | 'info';

export interface Finding {
  severity: Severity;
  code: string;
  message: string;
  /** Concrete alternatives the agent can offer (substitute flowers, arrangements, times). */
  suggestions?: string[];
}

export interface Flower {
  id: string;
  name: string;
  colors: string[];
  seasonMonths: number[]; // 1-12
  toxicTo: string[]; // e.g. ["cat"]
  strongScent: boolean;
  heavyPollen: boolean;
}

export interface Arrangement {
  id: string;
  name: string;
  description: string;
  category: 'arrangement' | 'addon';
  occasions: string[]; // occasions it is designed for, or ["*"]
  tags: string[]; // e.g. celebratory, funeral_only, family_only, balloon, latex, wrong_message
  colors: string[];
  flowerIds: string[];
  priceCents: number;
}

export type LocationType = 'funeral_home' | 'hospital' | 'venue' | 'residence' | 'office' | 'place_of_worship';

export interface DeliveryLocation {
  id: string;
  name: string;
  type: LocationType;
  address: string;
  openHour: number; // 0-23, earliest delivery hour
  closeHour: number; // latest delivery hour (exclusive)
  rules: {
    noFlowersWards?: string[];
    noLatexBalloons?: boolean;
    lowScentPreferred?: boolean;
    notes?: string;
  };
}

export interface Customer {
  id: string;
  name: string;
  phone: string;
  email: string | null;
  pets: string[];
  allergies: string[];
  preferences: string | null;
}

export interface Booking {
  id: string;
  customerId: string;
  occasion: string;
  status: 'confirmed' | 'deposit_paid' | 'cancelled' | 'dispatched' | 'delivered';
  order: OrderDraft;
  totalCents: number;
  dueNowCents: number;
  createdAt: string;
}

/** Everything the (pure) policy engine needs. Tools assemble this from the database. */
export interface PolicyEnv {
  now: Date;
  arrangements: Map<string, Arrangement>;
  flowers: Map<string, Flower>;
  location: DeliveryLocation | null;
  customer: Customer | null;
  weddingsBookedThatDay: number;
  /** Other active deliveries in the same 2-hour delivery window (van capacity). */
  deliveriesInSlot?: number;
}

export function parseLocal(s: string): Date {
  // "YYYY-MM-DDTHH:mm" without a zone is parsed as local time by the JS Date constructor.
  return new Date(s);
}

export function formatLocal(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function sameLocalDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

export const dollars = (cents: number) => `$${(cents / 100).toFixed(2)}`;
