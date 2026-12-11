/**
 * Centralised, validated configuration.
 *
 * Every secret comes from environment variables (never hard-coded). We validate
 * them once at start-up with zod so the app fails fast with a clear message
 * instead of failing later in the middle of a request.
 *
 * External travel-data keys are OPTIONAL: when a key is missing the matching
 * tool reports "unavailable" to the agent instead of inventing data.
 */
import 'dotenv/config';
import { z } from 'zod';

const optionalString = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() !== '' ? v.trim() : undefined));

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  CORS_ORIGIN: z.string().default('http://localhost:3000'),

  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),

  JWT_SECRET: z.string().min(16, 'JWT_SECRET must be at least 16 characters'),
  JWT_EXPIRES_IN: z.string().default('7d'),

  OPENAI_API_KEY: z.string().min(1, 'OPENAI_API_KEY is required'),
  OPENAI_MODEL: z.string().default('gpt-6-luna'),

  // Agent safety limits (controlled execution loops)
  AGENT_MAX_TOOL_ITERATIONS: z.coerce.number().int().min(1).max(20).default(8),
  AGENT_MAX_BUDGET_OPTIMIZATIONS: z.coerce.number().int().min(0).max(5).default(2),

  // Flight / hotel providers
  FLIGHT_PROVIDER: z.enum(['amadeus', 'serpapi']).default('serpapi'),
  HOTEL_PROVIDER: z.enum(['amadeus', 'serpapi']).default('serpapi'),
  AMADEUS_CLIENT_ID: optionalString,
  AMADEUS_CLIENT_SECRET: optionalString,
  AMADEUS_BASE_URL: z.string().default('https://test.api.amadeus.com'),
  SERPAPI_API_KEY: optionalString,

  GOOGLE_PLACES_API_KEY: optionalString,
  OPENWEATHER_API_KEY: optionalString,

  DEFAULT_CURRENCY: z.string().length(3).default('INR'),
});

const parsed = EnvSchema.safeParse(process.env);

if (!parsed.success) {
  const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
  // eslint-disable-next-line no-console
  console.error(`\n❌ Invalid environment configuration:\n${issues}\n\nCopy .env.example to .env and fill it in.\n`);
  process.exit(1);
}

export const env = parsed.data;
export type Env = typeof env;
