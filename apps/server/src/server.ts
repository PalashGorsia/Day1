import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { connectDb, disconnectDb } from './db/connect.js';
import { createApp } from './http/app.js';
import { Orchestrator } from './agent/orchestrator.js';
import { OpenAIProvider } from './agent/llm/openai.provider.js';
import { AvailabilityService } from './services/availability.service.js';
import { BookingService } from './services/booking.service.js';
import { CatalogService } from './services/catalog.service.js';

async function main() {
  await connectDb();
  let orchestrator: Orchestrator | null = null;
  if (env.OPENAI_API_KEY) {
    orchestrator = new Orchestrator(
      new OpenAIProvider({ apiKey: env.OPENAI_API_KEY }),
      { availability: new AvailabilityService(), catalog: new CatalogService(), booking: new BookingService() },
      { model: env.OPENAI_MODEL, routerModel: env.OPENAI_ROUTER_MODEL, maxSteps: env.MAX_AGENT_STEPS, tz: env.BUSINESS_TZ },
    );
  } else {
    logger.warn('OPENAI_API_KEY not set: /chat will return 503');
  }
  const app = createApp(orchestrator);
  const server = app.listen(env.PORT, () => logger.info(`API listening on :${env.PORT}`));

  const shutdown = (signal: string) => {
    logger.info({ signal }, 'Shutting down');
    server.close(async () => {
      await disconnectDb();
      process.exit(0);
    });
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err) => {
  logger.fatal({ err }, 'Failed to start');
  process.exit(1);
});
