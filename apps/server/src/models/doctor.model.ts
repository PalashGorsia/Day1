import { Schema, model, type InferSchemaType } from 'mongoose';

const doctorSchema = new Schema(
  {
    tenantId: { type: String, default: 'default', index: true },
    name: { type: String, required: true },
    specialty: { type: String, required: true, index: true },
    active: { type: Boolean, default: true },
  },
  { timestamps: true },
);

export type DoctorDoc = InferSchemaType<typeof doctorSchema>;
export const DoctorModel = model('Doctor', doctorSchema);
