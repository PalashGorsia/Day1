import { config } from 'dotenv';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

// Repo-root .env, regardless of the directory the process was started from.
config({ path: fileURLToPath(new URL('../../../../.env', import.meta.url)) });

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  MONGO_URI: z.string().default('mongodb://127.0.0.1:27017/booking_agent'),
  OPENAI_API_KEY: z.string().default(''),
  OPENAI_MODEL: z.string().default('gpt-4.1'),
  OPENAI_ROUTER_MODEL: z.string().default('gpt-4.1-mini'),
  BUSINESS_TZ: z.string().default('Asia/Kolkata'),
  MAX_AGENT_STEPS: z.coerce.number().int().min(1).max(12).default(6),
});

export type Env = z.infer<typeof EnvSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = EnvSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment configuration: ${issues}`);
  }
  return parsed.data;
}

export const env: Env = loadEnv();
