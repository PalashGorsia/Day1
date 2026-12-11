import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import { pinoHttp } from 'pino-http';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { errorHandler, notFound } from './middleware/error.js';
import { healthRouter } from './routes/v1/health.js';
import { bookingsRouter, chatRouter } from './routes/v1/chat.js';
import type { Orchestrator } from '../agent/orchestrator.js';

export function createApp(orchestrator: Orchestrator | null = null) {
  const app = express();
  app.disable('x-powered-by');
  app.use(helmet());
  app.use(cors({ origin: env.CORS_ORIGIN.split(',') }));
  app.use(express.json({ limit: '16kb' }));
  app.use(pinoHttp({ logger }));
  app.use(rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: true, legacyHeaders: false }));

  app.use('/api/v1', healthRouter);
  app.use('/api/v1', chatRouter(orchestrator));
  app.use('/api/v1', bookingsRouter());

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
