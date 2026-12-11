import type { RunContext } from '@openai/agents';
import type { FloristContext } from '../context.js';

export function ctxOf(rc?: RunContext<FloristContext>): FloristContext {
  if (!rc?.context?.repo) throw new Error('Florist context missing: pass { context } to run().');
  return rc.context;
}
