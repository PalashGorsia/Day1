import { Schema, model } from 'mongoose';

const traceSchema = new Schema(
  {
    tenantId: { type: String, default: 'default' },
    turnId: { type: String, required: true, unique: true },
    sessionId: { type: String, required: true, index: true },
    promptVersion: String,
    model: String,
    steps: {
      type: [{ tool: String, args: Schema.Types.Mixed, ms: Number, ok: Boolean, _id: false }],
      default: [],
    },
    promptTokens: { type: Number, default: 0 },
    completionTokens: { type: Number, default: 0 },
    latencyMs: Number,
    expiresAt: { type: Date, default: () => new Date(Date.now() + 30 * 24 * 3600 * 1000) },
  },
  { timestamps: true },
);

traceSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const TraceModel = model('Trace', traceSchema);
