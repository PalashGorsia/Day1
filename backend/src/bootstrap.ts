/**
 * Entry point: validate env → connect DB → migrate → init agent → listen.
 */
import { env } from './config/env';
import { closePool, verifyConnection } from './databases/postgres';
import { runMigrations } from './databases/migrate';
import { initTravelAgent } from './agents/travelAgent';
import { createApp } from './app';
import { logger } from './utils/logger';

async function main() {
  await verifyConnection();
  await runMigrations();
  await initTravelAgent();

  const server = createApp().listen(env.PORT, () => {
    logger.info(`🚀 Travel planner API listening on http://localhost:${env.PORT}`);
  });

  const shutdown = (signal: string) => {
    logger.info({ signal }, 'Shutting down');
    server.close(async () => {
      await closePool();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err) => {
  logger.fatal({ err }, 'Failed to start server');
  process.exit(1);
});
