import { createHash } from 'node:crypto';
import { customAlphabet } from 'nanoid';
import {
  BookingModel,
  ClinicAppointmentModel,
  DeliveryWindowModel,
  DoctorModel,
  FlowerOrderModel,
  ProductModel,
  SlotModel,
  type BookingBase,
  type ClinicAppointmentDoc,
  type FlowerOrderDoc,
} from '../models/index.js';
import type { Slots } from '../domains/types.js';
import { AvailabilityService, type SlotView, type WindowName } from './availability.service.js';
import { CatalogService, type ProductView } from './catalog.service.js';

const refSuffix = customAlphabet('23456789ABCDEFGHJKMNPQRSTUVWXYZ', 6);

export interface BookingView {
  ref: string;
  type: 'clinic' | 'florist';
  status: 'confirmed' | 'cancelled';
  summary: string;
  total?: number;
}

export type BookingResult =
  | { ok: true; booking: BookingView; duplicate: boolean }
  | {
      ok: false;
      code:
        | 'SLOT_UNAVAILABLE'
        | 'OUT_OF_STOCK'
        | 'PRODUCT_NOT_FOUND'
        | 'PRODUCT_AMBIGUOUS'
        | 'WINDOW_FULL'
        | 'NOT_FOUND'
        | 'ALREADY_CANCELLED';
      message: string;
      alternatives?: unknown;
    };

/** Stable key: the same session + same details always produce the same key. */
export function idempotencyKey(sessionId: string, domain: string, slots: Slots): string {
  const stable = JSON.stringify(Object.keys(slots).sort().map((k) => [k, slots[k]]));
  return createHash('sha256').update(`${sessionId}|${domain}|${stable}`).digest('hex').slice(0, 32);
}

const isDup = (err: unknown) => (err as { code?: number }).code === 11000;

export class BookingService {
  constructor(
    private availability = new AvailabilityService(),
    private catalog = new CatalogService(),
  ) {}

  private viewClinic(b: ClinicAppointmentDoc): BookingView {
    return {
      ref: b.ref,
      type: 'clinic',
      status: b.status,
      summary: `${b.specialty.replace('_', ' ')} with ${b.doctorName} on ${b.date} at ${b.time}`,
    };
  }

  private viewFlorist(b: FlowerOrderDoc): BookingView {
    return {
      ref: b.ref,
      type: 'florist',
      status: b.status,
      summary: `${b.quantity} x ${b.productName} on ${b.date} (${b.timeWindow}), ${b.fulfilment}`,
      total: b.total,
    };
  }

  private async existingByKey(key: string): Promise<BookingView | null> {
    const found = await BookingModel.findOne({ idempotencyKey: key }).lean<BookingBase>();
    if (!found) return null;
    return found.type === 'clinic'
      ? this.viewClinic(found as ClinicAppointmentDoc)
      : this.viewFlorist(found as FlowerOrderDoc);
  }

  /**
   * Book a clinic appointment. The slot is claimed with one atomic conditional update, so two
   * concurrent requests can never both get it. If the later insert fails, the slot is released.
   */
  async bookClinic(sessionId: string, slots: Slots): Promise<BookingResult> {
    const key = idempotencyKey(sessionId, 'clinic', slots);
    const prior = await this.existingByKey(key);
    if (prior) return { ok: true, booking: prior, duplicate: true };

    const filter: Record<string, unknown> = {
      specialty: slots.specialty,
      date: slots.preferredDate,
      time: slots.preferredTime,
      status: 'open',
    };
    if (slots.doctorId) filter.doctorId = slots.doctorId;

    const slot = await SlotModel.findOneAndUpdate(filter, { status: 'booked' }, { new: true });
    if (!slot) {
      const alternatives: SlotView[] = await this.availability.findClinicSlots({
        specialty: String(slots.specialty),
        date: String(slots.preferredDate),
        time: String(slots.preferredTime),
      });
      return {
        ok: false,
        code: 'SLOT_UNAVAILABLE',
        message: 'That slot is no longer available.',
        alternatives,
      };
    }

    try {
      const doctor = await DoctorModel.findById(slot.doctorId).lean();
      const doc = await ClinicAppointmentModel.create({
        ref: `CLN-${refSuffix()}`,
        customerName: slots.patientName,
        phone: slots.phone,
        sessionId,
        idempotencyKey: key,
        doctorId: slot.doctorId,
        doctorName: doctor?.name ?? 'Doctor',
        slotId: slot._id,
        specialty: slot.specialty,
        date: slot.date,
        time: slot.time,
        reason: slots.reasonForVisit,
        patientType: slots.patientType,
        audit: [{ action: 'created' }],
      });
      return { ok: true, booking: this.viewClinic(doc.toObject() as unknown as ClinicAppointmentDoc), duplicate: false };
    } catch (err) {
      await SlotModel.updateOne({ _id: slot._id }, { status: 'open' }); // compensate
      if (isDup(err)) {
        const again = await this.existingByKey(key);
        if (again) return { ok: true, booking: again, duplicate: true };
      }
      throw err;
    }
  }

  /** Book flowers: reserve stock and delivery capacity atomically, then insert; roll back on failure. */
  async bookFlowers(sessionId: string, slots: Slots): Promise<BookingResult> {
    const key = idempotencyKey(sessionId, 'florist', slots);
    const prior = await this.existingByKey(key);
    if (prior) return { ok: true, booking: prior, duplicate: true };

    const resolved = await this.catalog.resolve(String(slots.product));
    if (resolved.status === 'none') {
      return { ok: false, code: 'PRODUCT_NOT_FOUND', message: `We don't stock "${slots.product}".` };
    }
    if (resolved.status === 'ambiguous') {
      return {
        ok: false,
        code: 'PRODUCT_AMBIGUOUS',
        message: 'More than one product matches. Ask which one the customer means.',
        alternatives: resolved.candidates,
      };
    }
    const product: ProductView = resolved.product;
    const qty = Number(slots.quantity);
    const window = slots.timeWindow as WindowName;
    const date = String(slots.date);

    const stockClaim = await ProductModel.findOneAndUpdate(
      { _id: product.id, stock: { $gte: qty } },
      { $inc: { stock: -qty } },
    );
    if (!stockClaim) {
      return {
        ok: false,
        code: 'OUT_OF_STOCK',
        message: `Only ${product.stock} of ${product.name} left.`,
        alternatives: await this.catalog.search({ occasion: String(slots.occasion), limit: 3 }),
      };
    }

    await this.availability.ensureWindow(date, window);
    const windowClaim = await DeliveryWindowModel.findOneAndUpdate(
      { date, window, $expr: { $lt: ['$booked', '$capacity'] } },
      { $inc: { booked: 1 } },
    );
    if (!windowClaim) {
      await ProductModel.updateOne({ _id: product.id }, { $inc: { stock: qty } }); // compensate
      return { ok: false, code: 'WINDOW_FULL', message: `The ${window} window on ${date} is full.` };
    }

    try {
      const doc = await FlowerOrderModel.create({
        ref: `FLR-${refSuffix()}`,
        customerName: slots.customerName,
        phone: slots.phone,
        sessionId,
        idempotencyKey: key,
        productId: product.id,
        productName: product.name,
        quantity: qty,
        unitPrice: product.price,
        total: product.price * qty,
        occasion: slots.occasion,
        fulfilment: slots.fulfilment,
        deliveryAddress: slots.deliveryAddress,
        date,
        timeWindow: window,
        cardMessage: slots.cardMessage,
        recipientName: slots.recipientName,
        audit: [{ action: 'created' }],
      });
      return { ok: true, booking: this.viewFlorist(doc.toObject() as unknown as FlowerOrderDoc), duplicate: false };
    } catch (err) {
      await ProductModel.updateOne({ _id: product.id }, { $inc: { stock: qty } });
      await DeliveryWindowModel.updateOne({ date, window }, { $inc: { booked: -1 } });
      if (isDup(err)) {
        const again = await this.existingByKey(key);
        if (again) return { ok: true, booking: again, duplicate: true };
      }
      throw err;
    }
  }

  /** True when the booking exists and its phone ends with the given last digits. */
  async verifyOwnership(ref: string, phoneLast4: string): Promise<boolean> {
    const b = await BookingModel.findOne({ ref: ref.toUpperCase() }).lean<BookingBase>();
    return !!b && /^\d{4}$/.test(phoneLast4) && b.phone.endsWith(phoneLast4);
  }

  async getStatus(ref?: string, phone?: string): Promise<BookingView[]> {
    const filter: Record<string, unknown> = {};
    if (ref) filter.ref = ref.toUpperCase();
    else if (phone) filter.phone = phone;
    else return [];
    const found = await BookingModel.find(filter).sort({ createdAt: -1 }).limit(5).lean<BookingBase[]>();
    return found.map((b) =>
      b.type === 'clinic' ? this.viewClinic(b as ClinicAppointmentDoc) : this.viewFlorist(b as FlowerOrderDoc),
    );
  }

  /** Soft-cancel and release the held slot / stock / capacity. */
  async cancel(ref: string): Promise<BookingResult> {
    const b = await BookingModel.findOne({ ref: ref.toUpperCase() }).lean<BookingBase>();
    if (!b) return { ok: false, code: 'NOT_FOUND', message: `No booking with reference ${ref}.` };
    const claimed = await BookingModel.findOneAndUpdate(
      { _id: b._id, status: 'confirmed' },
      { status: 'cancelled', $push: { audit: { action: 'cancelled', at: new Date() } } },
    );
    if (!claimed) return { ok: false, code: 'ALREADY_CANCELLED', message: 'This booking is already cancelled.' };

    if (b.type === 'clinic') {
      const c = b as ClinicAppointmentDoc;
      await SlotModel.updateOne({ _id: c.slotId }, { status: 'open' });
      return { ok: true, booking: { ...this.viewClinic(c), status: 'cancelled' }, duplicate: false };
    }
    const f = b as FlowerOrderDoc;
    await ProductModel.updateOne({ _id: f.productId }, { $inc: { stock: f.quantity } });
    await DeliveryWindowModel.updateOne({ date: f.date, window: f.timeWindow }, { $inc: { booked: -1 } });
    return { ok: true, booking: { ...this.viewFlorist(f), status: 'cancelled' }, duplicate: false };
  }
}
