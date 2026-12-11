import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { ChatRequestSchema } from '@booking/shared';
import type { Orchestrator } from '../../../agent/orchestrator.js';
import { ConflictError } from '../../../agent/orchestrator.js';
import { ConversationModel, BookingModel } from '../../../models/index.js';
import { HttpError } from '../../middleware/error.js';

export function chatRouter(orchestrator: Orchestrator | null) {
  const r = Router();

  // Stricter limit for the expensive LLM endpoint.
  r.post('/chat', rateLimit({ windowMs: 60_000, limit: 20, standardHeaders: true, legacyHeaders: false }), async (req, res, next) => {
    try {
      if (!orchestrator) throw new HttpError(503, 'LLM_NOT_CONFIGURED', 'OPENAI_API_KEY is not configured on the server.');
      const body = ChatRequestSchema.parse(req.body);
      res.json(await orchestrator.handleTurn(body));
    } catch (err) {
      next(err instanceof ConflictError ? new HttpError(409, 'CONFLICT', err.message) : err);
    }
  });

  r.get('/sessions/:id', async (req, res, next) => {
    try {
      const c = await ConversationModel.findOne({ sessionId: req.params.id }).lean();
      if (!c) throw new HttpError(404, 'NOT_FOUND', 'Session not found');
      res.json({
        sessionId: c.sessionId,
        intent: c.intent,
        stage: c.stage,
        messages: (c.messages ?? []).map((m) => ({ role: m.role, content: m.content })),
      });
    } catch (err) {
      next(err);
    }
  });

  return r;
}

export function bookingsRouter() {
  const r = Router();
  r.get('/bookings', async (req, res, next) => {
    try {
      const sessionId = typeof req.query.sessionId === 'string' ? req.query.sessionId : undefined;
      if (!sessionId) throw new HttpError(400, 'VALIDATION_ERROR', 'sessionId is required');
      const docs = await BookingModel.find({ sessionId }).sort({ createdAt: -1 }).limit(50).lean();
      res.json(
        docs.map((raw) => { const d = raw as typeof raw & { type: string }; return {
          ref: d.ref,
          type: d.type,
          status: d.status,
          customerName: d.customerName,
          createdAt: d.createdAt,
          details: Object.fromEntries(
            Object.entries(d).filter(([k]) => !['_id', '__v', 'phone', 'sessionId', 'idempotencyKey', 'audit', 'tenantId', 'ref', 'type', 'status', 'customerName', 'createdAt', 'updatedAt', 'deliveryAddress'].includes(k)),
          ),
        }; }),
      );
    } catch (err) {
      next(err);
    }
  });
  return r;
}
