import { handoff, type Agent } from '@openai/agents';
import type { ModelChoice } from '../config/model.js';
import { OccasionBrief, type FloristContext } from '../context.js';
import { relevanceGuardrail } from '../guardrails/relevance.js';
import { toneGuardrail } from '../guardrails/tone.js';
import { buildConcierge } from './concierge.js';
import { buildSpecialist, type SpecialistKey } from './specialists.js';

export interface AgentOptions {
  model?: ModelChoice;
  guardrailModel?: ModelChoice;
  /** LLM classifiers for relevance and tone. The deterministic tone checks always run. */
  llmGuardrails?: boolean;
}

export interface FloristAgents {
  concierge: Agent<FloristContext>;
  specialists: Record<SpecialistKey, Agent<FloristContext>>;
  all: Agent<FloristContext>[];
}

/**
 * Wires the agent graph:
 *   Concierge --(handoff with an OccasionBrief)--> Wedding | Sympathy | Celebrations | Corporate
 *   every specialist --(handoff)--> Concierge, when the occasion changes
 */
export function buildAgents(opts: AgentOptions = {}): FloristAgents {
  const llm = opts.llmGuardrails ?? true;
  const gModel = opts.guardrailModel ?? opts.model;
  const concierge = buildConcierge(opts.model);

  const families = { wedding: 'wedding', sympathy: 'sympathy', celebrations: 'celebration', corporate: 'corporate' } as const;
  const specialists = Object.fromEntries(
    (Object.keys(families) as SpecialistKey[]).map((k) => [k, buildSpecialist(k, opts.model, [toneGuardrail(families[k], { llm, model: gModel })])]),
  ) as Record<SpecialistKey, Agent<FloristContext>>;

  concierge.handoffs = Object.values(specialists).map((agent) =>
    handoff(agent, {
      inputType: OccasionBrief,
      onHandoff: (rc, brief) => {
        (rc.context as FloristContext).brief = brief ?? null;
      },
    }),
  );
  for (const s of Object.values(specialists)) s.handoffs = [concierge];

  const all = [concierge, ...Object.values(specialists)];
  // Each turn starts with whichever agent spoke last, and input guardrails only run on the starting agent,
  // so every agent carries the relevance guardrail.
  const relevance = relevanceGuardrail({ llm, model: gModel });
  for (const a of all) a.inputGuardrails = [relevance];
  return { concierge, specialists, all };
}
