import { Schema, model, type InferSchemaType } from 'mongoose';

const slotSchema = new Schema(
  {
    tenantId: { type: String, default: 'default' },
    doctorId: { type: Schema.Types.ObjectId, ref: 'Doctor', required: true },
    specialty: { type: String, required: true },
    date: { type: String, required: true }, // YYYY-MM-DD (business timezone)
    time: { type: String, required: true }, // HH:MM
    status: { type: String, enum: ['open', 'booked'], default: 'open' },
  },
  { timestamps: true },
);

// A doctor can have only one slot at a given date+time: the DB guarantees no duplicates.
slotSchema.index({ doctorId: 1, date: 1, time: 1 }, { unique: true });
slotSchema.index({ specialty: 1, date: 1, status: 1, time: 1 });

export type SlotDoc = InferSchemaType<typeof slotSchema>;
export const SlotModel = model('Slot', slotSchema);
