/**
 * Model selection. The provider is a config choice, not a code change:
 *   MODEL_PROVIDER=openai  -> native OpenAI Agents SDK (model name string; tracing in the OpenAI dashboard)
 *   MODEL_PROVIDER=aisdk   -> any Vercel AI SDK provider through @openai/agents-extensions (installed separately)
 */
import { setTracingDisabled, type Model } from '@openai/agents';

export type ModelChoice = string | Model | undefined;

export interface ModelConfig {
  main: ModelChoice;
  guardrail: ModelChoice;
  provider: string;
}

export async function resolveModels(env: NodeJS.ProcessEnv = process.env): Promise<ModelConfig> {
  const provider = (env.MODEL_PROVIDER || 'openai').toLowerCase();
  const mainName = env.MODEL?.trim() || undefined;
  const guardName = env.GUARDRAIL_MODEL?.trim() || mainName;

  if (provider === 'openai') {
    if (!env.OPENAI_API_KEY) throw new Error('OPENAI_API_KEY is not set. Copy .env.example to .env and add your key.');
    return { provider, main: mainName, guardrail: guardName };
  }

  if (provider === 'aisdk') {
    const which = (env.AISDK_PROVIDER || 'anthropic').toLowerCase();
    if (!mainName) throw new Error('MODEL must be set when MODEL_PROVIDER=aisdk (e.g. MODEL=claude-sonnet-5-5).');
    const ext = await importOptional('@openai/agents-extensions/ai-sdk', '@openai/agents-extensions');
    const aisdk = ext.aisdk as (m: unknown) => Model;
    const pkg = `@ai-sdk/${which}`;
    const mod = await importOptional(pkg);
    const factory = mod[which] as ((name: string) => unknown) | undefined;
    if (typeof factory !== 'function') throw new Error(`${pkg} does not export "${which}()".`);
    // Traces are sent to OpenAI by default; turn them off when no OpenAI key is in play.
    if (!env.OPENAI_API_KEY) setTracingDisabled(true);
    return { provider: `aisdk/${which}`, main: aisdk(factory(mainName)), guardrail: aisdk(factory(guardName!)) };
  }

  throw new Error(`Unknown MODEL_PROVIDER "${provider}". Use "openai" or "aisdk".`);
}

async function importOptional(...specifiers: string[]): Promise<Record<string, unknown>> {
  for (const s of specifiers) {
    try {
      return (await import(s)) as Record<string, unknown>;
    } catch {
      /* try the next one */
    }
  }
  throw new Error(`Missing optional dependency: npm install ${specifiers[specifiers.length - 1].replace(/\/ai-sdk$/, '')}`);
}
