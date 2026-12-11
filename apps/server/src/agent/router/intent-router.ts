import { z } from 'zod';
import { zodToJsonSchema } from 'zod-to-json-schema';
import type { ConversationState } from '../../models/index.js';
import { listDomains } from '../../domains/registry.js';
import type { LLMProvider } from '../llm/provider.js';
import { buildRouterPrompt } from '../prompts/router.v1.js';

export const RouterDecisionSchema = z.object({
  intent: z.enum(['clinic', 'florist', 'status', 'cancel', 'smalltalk', 'unclear']),
  confidence: z.number().min(0).max(1),
  isSwitch: z.boolean(),
  reason: z.string(),
});
export type RouterDecision = z.infer<typeof RouterDecisionSchema>;

const jsonSchema = zodToJsonSchema(RouterDecisionSchema, { $refStrategy: 'none', target: 'jsonSchema7' }) as Record<string, unknown>;
delete jsonSchema.$schema;

const CLINIC_WORDS = /\b(doctor|dr\.?|clinic|appointment|checkup|check-up|consult\w*|dermatolog\w*|cardiolog\w*|pediatric\w*|physician|symptom\w*)\b/i;
const FLORIST_WORDS = /\b(flower\w*|bouquet\w*|roses?|lil(y|ies)|tulips?|orchids?|florist|garland|bloom)\b/i;
const STATUS_WORDS = /\b(status|my booking|booking ref\w*|reference|cancel\w*|reschedul\w*|CLN-|FLR-)/i;

/**
 * Cheap heuristic that decides whether the (paid) router call is needed this turn.
 * Unknown intent always routes; otherwise only when the text hints at a different topic.
 */
export function shouldRoute(conv: Pick<ConversationState, 'intent'>, message: string): boolean {
  if (conv.intent === 'unknown') return true;
  if (STATUS_WORDS.test(message)) return true;
  if (conv.intent === 'clinic') return FLORIST_WORDS.test(message);
  if (conv.intent === 'florist') return CLINIC_WORDS.test(message);
  return false;
}

export class IntentRouter {
  constructor(
    private provider: LLMProvider,
    private model: string,
  ) {}

  async route(conv: ConversationState, message: string): Promise<{ decision: RouterDecision; tokens: { promptTokens: number; completionTokens: number } }> {
    const recent = conv.messages
      .slice(-4)
      .map((m) => `${m.role}: ${m.content}`)
      .join('\n');
    const res = await this.provider.chat({
      model: this.model,
      temperature: 0,
      jsonSchema: { name: 'router_decision', schema: jsonSchema },
      messages: [
        { role: 'system', content: buildRouterPrompt(listDomains(), conv.intent) },
        { role: 'user', content: `Recent messages:\n${recent || '(none)'}\n\nLatest user message:\n${message}` },
      ],
    });
    const fallback: RouterDecision = { intent: 'unclear', confidence: 0, isSwitch: false, reason: 'unparseable router output' };
    try {
      const parsed = RouterDecisionSchema.safeParse(JSON.parse(res.content ?? ''));
      return { decision: parsed.success ? parsed.data : fallback, tokens: res.usage };
    } catch {
      return { decision: fallback, tokens: res.usage };
    }
  }
}
