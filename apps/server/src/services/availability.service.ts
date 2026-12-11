import { DeliveryWindowModel, DoctorModel, SlotModel } from '../models/index.js';

export interface SlotView {
  doctorId: string;
  doctorName: string;
  specialty: string;
  date: string;
  time: string;
}

export const WINDOW_START_HOUR = { morning: 9, afternoon: 13, evening: 17 } as const;
export type WindowName = keyof typeof WINDOW_START_HOUR;
export const DEFAULT_WINDOW_CAPACITY = 10;
/** Same-day orders need this many hours of lead time before the window starts. */
export const MIN_LEAD_HOURS = 2;

const toMinutes = (t: string) => {
  const [h, m] = t.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};

export class AvailabilityService {
  /**
   * Open slots for a specialty on a date, nearest to the preferred time first.
   * If nothing is open that day, looks ahead up to `lookAheadDays`.
   */
  async findClinicSlots(opts: {
    specialty: string;
    date: string;
    time?: string;
    doctorId?: string;
    limit?: number;
    lookAheadDays?: number;
  }): Promise<SlotView[]> {
    const limit = opts.limit ?? 5;
    const dates = [opts.date];
    for (let i = 1; i <= (opts.lookAheadDays ?? 3); i++) {
      const d = new Date(`${opts.date}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() + i);
      dates.push(d.toISOString().slice(0, 10));
    }
    const doctors = await DoctorModel.find({ specialty: opts.specialty, active: true }).lean();
    const nameById = new Map(doctors.map((d) => [String(d._id), d.name]));

    const out: SlotView[] = [];
    for (const date of dates) {
      const filter: Record<string, unknown> = {
        specialty: opts.specialty,
        date,
        status: 'open',
        doctorId: { $in: doctors.map((d) => d._id) },
      };
      if (opts.doctorId) filter.doctorId = opts.doctorId;
      const slots = await SlotModel.find(filter).lean();
      const target = opts.time ? toMinutes(opts.time) : 0;
      slots.sort((a, b) => Math.abs(toMinutes(a.time) - target) - Math.abs(toMinutes(b.time) - target));
      for (const s of slots) {
        out.push({
          doctorId: String(s.doctorId),
          doctorName: nameById.get(String(s.doctorId)) ?? 'Doctor',
          specialty: s.specialty,
          date: s.date,
          time: s.time,
        });
      }
      if (out.length >= limit) break;
    }
    return out.slice(0, limit);
  }

  async isClinicSlotOpen(opts: { specialty: string; date: string; time: string; doctorId?: string }) {
    const filter: Record<string, unknown> = {
      specialty: opts.specialty,
      date: opts.date,
      time: opts.time,
      status: 'open',
    };
    if (opts.doctorId) filter.doctorId = opts.doctorId;
    return (await SlotModel.exists(filter)) !== null;
  }

  async listDoctors(specialty?: string) {
    const filter: Record<string, unknown> = { active: true };
    if (specialty) filter.specialty = specialty;
    const docs = await DoctorModel.find(filter).lean();
    return docs.map((d) => ({ id: String(d._id), name: d.name, specialty: d.specialty }));
  }

  /** Make sure a DeliveryWindow row exists (race-safe) and return it. */
  async ensureWindow(date: string, window: WindowName) {
    try {
      await DeliveryWindowModel.updateOne(
        { date, window },
        { $setOnInsert: { capacity: DEFAULT_WINDOW_CAPACITY, booked: 0 } },
        { upsert: true },
      );
    } catch (err) {
      if ((err as { code?: number }).code !== 11000) throw err; // concurrent upsert: fine
    }
    return DeliveryWindowModel.findOne({ date, window }).lean();
  }

  /** Windows with spare capacity on a date, honouring same-day lead time. */
  async findDeliveryWindows(
    date: string,
    opts: { now?: Date; tz: string; today: string },
  ): Promise<{ window: WindowName; remaining: number }[]> {
    const now = opts.now ?? new Date();
    const out: { window: WindowName; remaining: number }[] = [];
    for (const window of Object.keys(WINDOW_START_HOUR) as WindowName[]) {
      if (date === opts.today) {
        const hourNow = Number(
          new Intl.DateTimeFormat('en-GB', { timeZone: opts.tz, hour: '2-digit', hour12: false }).format(now),
        );
        if (WINDOW_START_HOUR[window] - hourNow < MIN_LEAD_HOURS) continue;
      }
      const w = await this.ensureWindow(date, window);
      const remaining = (w?.capacity ?? 0) - (w?.booked ?? 0);
      if (remaining > 0) out.push({ window, remaining });
    }
    return out;
  }
}
