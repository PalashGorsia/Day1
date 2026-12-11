import mongoose from 'mongoose';
import { randomUUID } from 'node:crypto';

/** Connects to a unique throwaway database on the local/CI MongoDB and drops it afterwards. */
export async function useTestDb() {
  const base = process.env.TEST_MONGO_URI ?? 'mongodb://127.0.0.1:27017';
  const dbName = `booking_test_${randomUUID().slice(0, 8)}`;
  await mongoose.connect(`${base}/${dbName}`, { serverSelectionTimeoutMS: 3000 });
  await mongoose.connection.syncIndexes?.();
  return {
    dbName,
    async close() {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    },
  };
}
