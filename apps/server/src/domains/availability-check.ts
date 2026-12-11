import type { ToolContext } from '../agent/core/tool-registry.js';
import type { DomainDefinition, Slots } from './types.js';
import type { WindowName } from '../services/availability.service.js';

export type AvailabilityCheck =
  | { ok: true; extraSummary: string[] }
  | { ok: false; message: string; options?: unknown };

/** Deterministic availability check run by the server once all required details are present. */
export async function checkAvailability(
  domain: DomainDefinition,
  slots: Slots,
  ctx: ToolContext,
): Promise<AvailabilityCheck> {
  return domain.id === 'clinic' ? checkClinic(slots, ctx) : checkFlorist(slots, ctx);
}

async function checkClinic(slots: Slots, ctx: ToolContext): Promise<AvailabilityCheck> {
  const q = {
    specialty: String(slots.specialty),
    date: String(slots.preferredDate),
    time: String(slots.preferredTime),
    doctorId: slots.doctorId ? String(slots.doctorId) : undefined,
  };
  if (await ctx.services.availability.isClinicSlotOpen(q)) return { ok: true, extraSummary: [] };
  const options = await ctx.services.availability.findClinicSlots(q);
  return {
    ok: false,
    message: `No ${q.specialty.replace('_', ' ')} slot is open on ${q.date} at ${q.time}.`,
    options,
  };
}

async function checkFlorist(slots: Slots, ctx: ToolContext): Promise<AvailabilityCheck> {
  const resolved = await ctx.services.catalog.resolve(String(slots.product));
  if (resolved.status === 'none') {
    const options = await ctx.services.catalog.search({ occasion: String(slots.occasion) });
    return { ok: false, message: `We don't stock "${slots.product}".`, options };
  }
  if (resolved.status === 'ambiguous') {
    return {
      ok: false,
      message: `"${slots.product}" matches several products. Ask the user which one they mean.`,
      options: resolved.candidates,
    };
  }
  const product = resolved.product;
  const qty = Number(slots.quantity);
  if (product.stock < qty) {
    return {
      ok: false,
      message: `Only ${product.stock} of ${product.name} are in stock.`,
      options: await ctx.services.catalog.search({ occasion: String(slots.occasion) }),
    };
  }
  const windows = await ctx.services.availability.findDeliveryWindows(String(slots.date), {
    now: ctx.now,
    tz: ctx.tz,
    today: ctx.today,
  });
  const wanted = slots.timeWindow as WindowName;
  if (!windows.some((w) => w.window === wanted)) {
    return {
      ok: false,
      message: `The ${wanted} window on ${slots.date} is not available.`,
      options: { availableWindows: windows.map((w) => w.window) },
    };
  }
  // Slots hold the user's wording; the matched product is what we will actually book.
  return {
    ok: true,
    extraSummary: [`Matched product: ${product.name} at ${product.price} each`, `Total: ${product.price * qty}`],
  };
}
