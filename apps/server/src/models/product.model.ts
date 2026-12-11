import { Schema, model, type InferSchemaType } from 'mongoose';

const productSchema = new Schema(
  {
    tenantId: { type: String, default: 'default' },
    sku: { type: String, required: true, unique: true },
    name: { type: String, required: true },
    category: { type: String, required: true },
    occasions: { type: [String], default: [] },
    colors: { type: [String], default: [] },
    price: { type: Number, required: true, min: 0 },
    stock: { type: Number, required: true, min: 0 },
  },
  { timestamps: true },
);

export type ProductDoc = InferSchemaType<typeof productSchema>;
export const ProductModel = model('Product', productSchema);
