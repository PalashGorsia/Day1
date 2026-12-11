import { Schema, model, type Types } from 'mongoose';

const auditSchema = new Schema(
  { at: { type: Date, default: Date.now }, action: String, note: String },
  { _id: false },
);

const baseOptions = { discriminatorKey: 'type', timestamps: true } as const;

const bookingSchema = new Schema(
  {
    tenantId: { type: String, default: 'default' },
    ref: { type: String, required: true, unique: true },
    status: { type: String, enum: ['confirmed', 'cancelled'], default: 'confirmed', index: true },
    customerName: { type: String, required: true },
    phone: { type: String, required: true, index: true },
    sessionId: { type: String, required: true, index: true },
    idempotencyKey: { type: String, required: true, unique: true },
    audit: { type: [auditSchema], default: [] },
  },
  baseOptions,
);

export interface BookingBase {
  _id: Types.ObjectId;
  type: 'clinic' | 'florist';
  ref: string;
  status: 'confirmed' | 'cancelled';
  customerName: string;
  phone: string;
  sessionId: string;
  idempotencyKey: string;
  createdAt: Date;
}

export const BookingModel = model('Booking', bookingSchema);

export interface ClinicAppointmentDoc extends BookingBase {
  type: 'clinic';
  doctorId: Types.ObjectId;
  doctorName: string;
  slotId: Types.ObjectId;
  specialty: string;
  date: string;
  time: string;
  reason: string;
  patientType: 'new' | 'returning';
}

export interface FlowerOrderDoc extends BookingBase {
  type: 'florist';
  productId: Types.ObjectId;
  productName: string;
  quantity: number;
  unitPrice: number;
  total: number;
  occasion: string;
  fulfilment: 'delivery' | 'pickup';
  deliveryAddress?: string;
  date: string;
  timeWindow: 'morning' | 'afternoon' | 'evening';
  cardMessage?: string;
  recipientName?: string;
}

export const ClinicAppointmentModel = BookingModel.discriminator(
  'clinic',
  new Schema(
    {
      doctorId: { type: Schema.Types.ObjectId, required: true },
      doctorName: { type: String, required: true },
      slotId: { type: Schema.Types.ObjectId, required: true },
      specialty: { type: String, required: true },
      date: { type: String, required: true },
      time: { type: String, required: true },
      reason: { type: String, required: true },
      patientType: { type: String, enum: ['new', 'returning'], required: true },
    },
    { discriminatorKey: 'type' },
  ),
);

export const FlowerOrderModel = BookingModel.discriminator(
  'florist',
  new Schema(
    {
      productId: { type: Schema.Types.ObjectId, required: true },
      productName: { type: String, required: true },
      quantity: { type: Number, required: true, min: 1 },
      unitPrice: { type: Number, required: true },
      total: { type: Number, required: true },
      occasion: { type: String, required: true },
      fulfilment: { type: String, enum: ['delivery', 'pickup'], required: true },
      deliveryAddress: String,
      date: { type: String, required: true },
      timeWindow: { type: String, enum: ['morning', 'afternoon', 'evening'], required: true },
      cardMessage: String,
      recipientName: String,
    },
    { discriminatorKey: 'type' },
  ),
);
