import pino from 'pino';

const isDev = process.env.NODE_ENV !== 'production';

export const logger = pino({
  level: process.env.LOG_LEVEL ?? (isDev ? 'debug' : 'info'),
  transport: isDev ? { target: 'pino-pretty', options: { colorize: true, translateTime: 'HH:MM:ss' } } : undefined,
  // Never log secrets even if someone passes a request object with headers.
  redact: ['req.headers.authorization', '*.password', '*.apiKey', '*.api_key'],
});
