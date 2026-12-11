import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AnthropicLLM } from './anthropic.js';
import { LocalLLM } from './local.js';

/** True when the Anthropic SDK can find credentials: env key/token or an `ant auth login` profile. */
export function hasAnthropicCredentials() {
  if (process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN || process.env.ANTHROPIC_PROFILE) return true;
  const configHome = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return fs.existsSync(path.join(configHome, 'anthropic'));
}

/**
 * LLM_PROVIDER:
 *   auto (default) — Claude when credentials exist, otherwise local mode
 *   anthropic      — always Claude
 *   local          — rule-based local mode, no API key or network needed
 */
export function createLLM({ provider = process.env.LLM_PROVIDER || 'auto', environments } = {}) {
  const resolved = provider === 'auto' ? (hasAnthropicCredentials() ? 'anthropic' : 'local') : provider;
  switch (resolved) {
    case 'anthropic':
      return new AnthropicLLM();
    case 'local':
      return new LocalLLM({ environments });
    default:
      throw new Error(`Unknown LLM_PROVIDER "${provider}" (use auto, anthropic or local)`);
  }
}

export function describeLLMError(err) {
  return AnthropicLLM.describeError(err);
}
