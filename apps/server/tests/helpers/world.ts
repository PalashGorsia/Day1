import mongoose from 'mongoose';
import { useTestDb } from './db.js';
import { seed } from '../../src/scripts/seed.js';
import { BookingModel, ConversationModel } from '../../src/models/index.js';
import { AvailabilityService } from '../../src/services/availability.service.js';
import { BookingService } from '../../src/services/booking.service.js';
import { CatalogService } from '../../src/services/catalog.service.js';
import { Orchestrator } from '../../src/agent/orchestrator.js';
import { todayInTz } from '../../src/lib/time.js';
import type { LLMProvider } from '../../src/agent/llm/provider.js';

export const TZ = 'Asia/Kolkata';

/** A date `daysAhead` from today that is not a Sunday (the seed has no Sunday clinic slots). */
export function futureDate(daysAhead = 2): string {
  const d = new Date(`${todayInTz(TZ)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + daysAhead);
  if (d.getUTCDay() === 0) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

export async function createWorld() {
  const db = await useTestDb();
  await Promise.all(Object.values(mongoose.models).map((m) => m.syncIndexes()));
  const services = {
    availability: new AvailabilityService(),
    catalog: new CatalogService(),
    booking: new BookingService(),
  };
  return {
    services,
    db,
    orchestrator: (provider: LLMProvider) =>
      new Orchestrator(provider, services, { model: 'test', routerModel: 'test-router', maxSteps: 6, tz: TZ }),
    async reset() {
      await Promise.all([BookingModel.deleteMany({}), ConversationModel.deleteMany({})]);
      await seed(7, { stock: 'catalog' });
    },
    close: () => db.close(),
  };
}
