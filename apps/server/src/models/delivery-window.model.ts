import { Schema, model, type InferSchemaType } from 'mongoose';

const deliveryWindowSchema = new Schema(
  {
    tenantId: { type: String, default: 'default' },
    date: { type: String, required: true },
    window: { type: String, enum: ['morning', 'afternoon', 'evening'], required: true },
    capacity: { type: Number, required: true, min: 0 },
    booked: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true },
);

deliveryWindowSchema.index({ date: 1, window: 1 }, { unique: true });

export type DeliveryWindowDoc = InferSchemaType<typeof deliveryWindowSchema>;
export const DeliveryWindowModel = model('DeliveryWindow', deliveryWindowSchema);
