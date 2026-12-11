/**
 * Express application (no listening here, so it can be tested in isolation).
 */
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { env } from './config/env';
import { authRouter } from './routes/auth.routes';
import { travelRouter } from './routes/travel.routes';
import { errorHandler, notFoundHandler } from './middleware/errorHandler';
import { isAmadeusConfigured } from './services/amadeus.client';
import { isSerpApiConfigured } from './services/serpapi.client';

export function createApp() {
  const app = express();

  app.use(helmet());
  app.use(cors({ origin: env.CORS_ORIGIN.split(',').map((s) => s.trim()), credentials: false }));
  app.use(express.json({ limit: '100kb' }));

  /** Health + which data providers are live (never exposes the keys). */
  app.get('/api/health', (_req, res) => {
    const flightsReady = env.FLIGHT_PROVIDER === 'amadeus' ? isAmadeusConfigured() : isSerpApiConfigured();
    const hotelsReady = env.HOTEL_PROVIDER === 'amadeus' ? isAmadeusConfigured() : isSerpApiConfigured();
    res.json({
      status: 'ok',
      model: env.OPENAI_MODEL,
      providers: {
        flights: { provider: env.FLIGHT_PROVIDER, configured: flightsReady },
        hotels: { provider: env.HOTEL_PROVIDER, configured: hotelsReady },
        places: { provider: 'google_places', configured: Boolean(env.GOOGLE_PLACES_API_KEY) },
        weather: { provider: 'openweather', configured: Boolean(env.OPENWEATHER_API_KEY) },
      },
    });
  });

  app.use('/api/auth', authRouter);
  app.use('/api/travel', travelRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
