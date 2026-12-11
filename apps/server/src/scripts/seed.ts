import { connectDb, disconnectDb } from '../db/connect.js';
import { env } from '../config/env.js';
import { todayInTz } from '../lib/time.js';
import { DeliveryWindowModel, DoctorModel, ProductModel, SlotModel } from '../models/index.js';

const DOCTORS = [
  { name: 'Dr. Meera Iyer', specialty: 'general_physician' },
  { name: 'Dr. Arjun Nair', specialty: 'general_physician' },
  { name: 'Dr. Kavita Shah', specialty: 'dermatology' },
  { name: 'Dr. Rohan Mehta', specialty: 'pediatrics' },
  { name: 'Dr. Sunita Rao', specialty: 'cardiology' },
  { name: 'Dr. Vikram Singh', specialty: 'orthopedics' },
  { name: 'Dr. Anita Desai', specialty: 'gynecology' },
  { name: 'Dr. Farhan Ali', specialty: 'ent' },
];

const TIMES = ['09:00', '09:30', '10:00', '10:30', '11:00', '11:30', '14:00', '14:30', '15:00', '15:30', '16:00', '17:00', '17:30', '18:00'];

const PRODUCTS = [
  { sku: 'ROSE-RED-12', name: 'Red Roses Bouquet', category: 'roses', colors: ['red'], occasions: ['birthday', 'anniversary', 'valentine'], price: 899, stock: 40 },
  { sku: 'ROSE-PINK-12', name: 'Pink Roses Bouquet', category: 'roses', colors: ['pink'], occasions: ['birthday', 'mothers day', 'thank you'], price: 849, stock: 30 },
  { sku: 'ROSE-WHITE-12', name: 'White Roses Bouquet', category: 'roses', colors: ['white'], occasions: ['sympathy', 'wedding', 'anniversary'], price: 899, stock: 25 },
  { sku: 'LILY-WHITE', name: 'White Lilies Bunch', category: 'lilies', colors: ['white'], occasions: ['sympathy', 'get well', 'wedding'], price: 749, stock: 20 },
  { sku: 'TULIP-MIX', name: 'Mixed Tulips Bunch', category: 'tulips', colors: ['yellow', 'pink', 'red'], occasions: ['birthday', 'thank you', 'congratulations'], price: 999, stock: 15 },
  { sku: 'ORCH-PURPLE', name: 'Purple Orchid Stem', category: 'orchids', colors: ['purple'], occasions: ['anniversary', 'housewarming'], price: 1299, stock: 12 },
  { sku: 'SUN-BUNCH', name: 'Sunflower Bunch', category: 'sunflowers', colors: ['yellow'], occasions: ['get well', 'birthday', 'congratulations'], price: 599, stock: 35 },
  { sku: 'CARN-MIX', name: 'Carnation Mix Basket', category: 'carnations', colors: ['red', 'pink', 'white'], occasions: ['mothers day', 'thank you', 'birthday'], price: 649, stock: 28 },
  { sku: 'LUX-BASKET', name: 'Luxury Flower Basket', category: 'arrangements', colors: ['mixed'], occasions: ['wedding', 'anniversary', 'housewarming'], price: 2499, stock: 8 },
  { sku: 'MARI-GARLAND', name: 'Marigold Garland', category: 'garlands', colors: ['orange', 'yellow'], occasions: ['festival', 'housewarming', 'wedding'], price: 299, stock: 60 },
];

const addDays = (date: string, n: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

export interface SeedOptions {
  /** 'plenty' (default) stocks 500 of everything for demos; 'catalog' keeps the small realistic numbers (used by tests). */
  stock?: 'plenty' | 'catalog';
}

export async function seed(days = 14, opts: SeedOptions = {}): Promise<void> {
  const today = todayInTz(env.BUSINESS_TZ);
  await Promise.all([
    DoctorModel.deleteMany({}),
    SlotModel.deleteMany({}),
    ProductModel.deleteMany({}),
    DeliveryWindowModel.deleteMany({}),
  ]);
  const doctors = await DoctorModel.insertMany(DOCTORS);
  const slots = [];
  for (let i = 0; i < days; i++) {
    const date = addDays(today, i);
    if (new Date(`${date}T00:00:00Z`).getUTCDay() === 0) continue; // clinic closed on Sundays
    for (const doc of doctors) {
      for (const time of TIMES) slots.push({ doctorId: doc._id, specialty: doc.specialty, date, time });
    }
  }
  await SlotModel.insertMany(slots);
  const plenty = (opts.stock ?? 'plenty') === 'plenty';
  await ProductModel.insertMany(PRODUCTS.map((p) => (plenty ? { ...p, stock: 500 } : p)));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await connectDb();
  await seed();
  console.log('Seeded doctors, slots and products.');
  await disconnectDb();
}
