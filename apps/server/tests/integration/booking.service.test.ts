import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import mongoose from 'mongoose';
import { useTestDb } from '../helpers/db.js';
import { seed } from '../../src/scripts/seed.js';
import { BookingService } from '../../src/services/booking.service.js';
import { AvailabilityService } from '../../src/services/availability.service.js';
import { CatalogService } from '../../src/services/catalog.service.js';
import { BookingModel, ProductModel, SlotModel } from '../../src/models/index.js';
import { todayInTz } from '../../src/lib/time.js';
import { env } from '../../src/config/env.js';
import '../../src/models/index.js';

let db: Awaited<ReturnType<typeof useTestDb>>;
const bookings = new BookingService();
const availability = new AvailabilityService();
const catalog = new CatalogService();
const tomorrow = (() => {
  const d = new Date(`${todayInTz(env.BUSINESS_TZ)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 2);
  // avoid Sundays (seed skips them)
  if (d.getUTCDay() === 0) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
})();

const clinicSlots = (over: Record<string, unknown> = {}) => ({
  reasonForVisit: 'skin rash',
  specialty: 'dermatology',
  preferredDate: tomorrow,
  preferredTime: '10:00',
  patientName: 'Asha Rao',
  phone: '+919876543210',
  patientType: 'new',
  ...over,
});

const floristSlots = (over: Record<string, unknown> = {}) => ({
  occasion: 'birthday',
  product: 'red roses',
  quantity: 2,
  fulfilment: 'delivery',
  deliveryAddress: '12 MG Road, Bengaluru 560001',
  date: tomorrow,
  timeWindow: 'morning',
  customerName: 'Priya',
  phone: '+919876500000',
  ...over,
});

beforeAll(async () => {
  db = await useTestDb();
  await Promise.all(Object.values(mongoose.models).map((m) => m.syncIndexes()));
});
afterAll(async () => db.close());
beforeEach(async () => {
  await BookingModel.deleteMany({});
  await seed(5, { stock: 'catalog' });
});

describe('clinic booking', () => {
  it('books an open slot and returns a CLN ref', async () => {
    const r = await bookings.bookClinic('sess-1', clinicSlots());
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.booking.ref).toMatch(/^CLN-[A-Z0-9]{6}$/);
  });

  it('is idempotent for the same session and details', async () => {
    const a = await bookings.bookClinic('sess-1', clinicSlots());
    const b = await bookings.bookClinic('sess-1', clinicSlots());
    expect(a.ok && b.ok && a.booking.ref === b.booking.ref && b.duplicate).toBe(true);
    expect(await SlotModel.countDocuments({ status: 'booked' })).toBe(1);
  });

  it('never double-books a slot under concurrency', async () => {
    const doctor = (await availability.listDoctors('dermatology'))[0]!;
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        bookings.bookClinic(`sess-${i}`, clinicSlots({ doctorId: doctor.id, patientName: `Patient ${i}` })),
      ),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    const failed = results.find((r) => !r.ok);
    expect(failed && !failed.ok && failed.code).toBe('SLOT_UNAVAILABLE');
  });

  it('offers alternatives when the slot is taken', async () => {
    const doctor = (await availability.listDoctors('dermatology'))[0]!;
    await bookings.bookClinic('s1', clinicSlots({ doctorId: doctor.id }));
    const r = await bookings.bookClinic('s2', clinicSlots({ doctorId: doctor.id }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect((r.alternatives as unknown[]).length).toBeGreaterThan(0);
  });

  it('releases the slot on cancel', async () => {
    const r = await bookings.bookClinic('s1', clinicSlots());
    if (!r.ok) throw new Error('setup failed');
    expect((await bookings.cancel(r.booking.ref)).ok).toBe(true);
    expect(await SlotModel.countDocuments({ status: 'booked' })).toBe(0);
    const again = await bookings.cancel(r.booking.ref);
    expect(!again.ok && again.code).toBe('ALREADY_CANCELLED');
  });
});

describe('flower booking', () => {
  it('books, decrements stock and computes the total', async () => {
    const r = await bookings.bookFlowers('s1', floristSlots());
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.booking.ref).toMatch(/^FLR-/);
      expect(r.booking.total).toBe(899 * 2);
    }
    const p = await ProductModel.findOne({ sku: 'ROSE-RED-12' }).lean();
    expect(p?.stock).toBe(38);
  });

  it('rejects when stock is insufficient and leaves stock untouched', async () => {
    const r = await bookings.bookFlowers('s1', floristSlots({ product: 'luxury flower basket', quantity: 9 }));
    expect(!r.ok && r.code).toBe('OUT_OF_STOCK');
    expect((await ProductModel.findOne({ sku: 'LUX-BASKET' }).lean())?.stock).toBe(8);
  });

  it('never oversells under concurrency', async () => {
    const results = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        bookings.bookFlowers(`s${i}`, floristSlots({ product: 'luxury flower basket', quantity: 2, customerName: `C${i}` })),
      ),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(4); // 8 stock / 2 each
    expect((await ProductModel.findOne({ sku: 'LUX-BASKET' }).lean())?.stock).toBe(0);
  });

  it('reports unknown and ambiguous products', async () => {
    const none = await bookings.bookFlowers('s1', floristSlots({ product: 'spaceship' }));
    expect(!none.ok && none.code).toBe('PRODUCT_NOT_FOUND');
    const amb = await bookings.bookFlowers('s2', floristSlots({ product: 'roses' }));
    expect(!amb.ok && amb.code).toBe('PRODUCT_AMBIGUOUS');
  });

  it('restores stock on cancel', async () => {
    const r = await bookings.bookFlowers('s1', floristSlots());
    if (!r.ok) throw new Error('setup failed');
    await bookings.cancel(r.booking.ref);
    expect((await ProductModel.findOne({ sku: 'ROSE-RED-12' }).lean())?.stock).toBe(40);
  });
});

describe('availability & catalog', () => {
  it('returns slots nearest to the preferred time', async () => {
    const slots = await availability.findClinicSlots({ specialty: 'dermatology', date: tomorrow, time: '17:10' });
    expect(slots[0]?.time).toBe('17:00');
    expect(slots.length).toBeLessThanOrEqual(5);
  });

  it('searches the catalog by occasion and color', async () => {
    const r = await catalog.search({ occasion: 'sympathy', color: 'white' });
    expect(r.map((p) => p.sku)).toEqual(expect.arrayContaining(['ROSE-WHITE-12', 'LILY-WHITE']));
  });

  it('hides morning windows too close to now on the same day', async () => {
    const today = todayInTz(env.BUSINESS_TZ);
    const now = new Date(`${today}T08:00:00+05:30`);
    const w = await availability.findDeliveryWindows(today, { now, tz: 'Asia/Kolkata', today });
    expect(w.map((x) => x.window)).not.toContain('morning');
    expect(w.map((x) => x.window)).toContain('evening');
  });
});
