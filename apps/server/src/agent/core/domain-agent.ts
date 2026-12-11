import type { ConversationState } from '../../models/index.js';
import { listDomains } from '../../domains/registry.js';
import type { DomainDefinition } from '../../domains/types.js';
import type { ChatMessage, LLMProvider } from '../llm/provider.js';
import { buildSystemPrompt } from '../prompts/system.v1.js';
import type { Tracer } from '../tracing/tracer.js';
import { executeTool } from './tool-executor.js';
import { toolsFor, toToolSpec, type Services, type ToolContext } from './tool-registry.js';

const HISTORY_LIMIT = 12;
export const FALLBACK_REPLY = "Sorry, I'm having trouble completing that. Could you rephrase or try again?";

export interface AgentRunInput {
  conv: ConversationState;
  domain: DomainDefinition | null;
  userMessage: string;
  notes: string[];
  tracer: Tracer;
}

export interface AgentConfig {
  model: string;
  maxSteps: number;
  tz: string;
  today: string;
  now: Date;
}

const weekdayOf = (date: string) =>
  new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));

/** The generic tool-calling loop. Domain behaviour comes entirely from config and the tool registry. */
export class DomainAgent {
  constructor(
    private provider: LLMProvider,
    private services: Services,
    private cfg: AgentConfig,
  ) {}

  async run(input: AgentRunInput): Promise<{ reply: string; bookingRef?: string; toolOutputs: string[] }> {
    const { conv, domain, tracer } = input;
    const ctx: ToolContext = {
      conv,
      domain,
      services: this.services,
      today: this.cfg.today,
      tz: this.cfg.tz,
      now: this.cfg.now,
    };

    const history: ChatMessage[] = conv.messages
      .filter((m) => m.role === 'user' || m.role === 'assistant')
      .slice(-HISTORY_LIMIT)
      .map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content }));
    const turnMessages: ChatMessage[] = [{ role: 'user', content: input.userMessage }];
    const toolOutputs: string[] = [];

    for (let step = 0; step < this.cfg.maxSteps; step++) {
      // Rebuilt every step: stage and missing fields change as tools run.
      const system = buildSystemPrompt({
        domain,
        allDomains: listDomains(),
        stage: conv.stage,
        slots: conv.slots,
        today: this.cfg.today,
        weekday: weekdayOf(this.cfg.today),
        tz: this.cfg.tz,
        notes: input.notes,
      });
      const tools = toolsFor(conv.stage, domain).map((t) => toToolSpec(t, domain));

      const res = await this.provider.chat({
        model: this.cfg.model,
        messages: [{ role: 'system', content: system }, ...history, ...turnMessages],
        tools,
      });
      tracer.addUsage(res.usage);

      if (!res.toolCalls.length) {
        const text = res.content?.trim();
        return { reply: text || FALLBACK_REPLY, bookingRef: ctx.bookingRef, toolOutputs };
      }

      turnMessages.push({ role: 'assistant', content: res.content, toolCalls: res.toolCalls });
      for (const call of res.toolCalls) {
        const run = await executeTool(call.name, call.arguments, ctx);
        tracer.recordTool(run);
        toolOutputs.push(run.output);
        turnMessages.push({ role: 'tool', toolCallId: call.id, content: run.output });
      }
    }
    return { reply: FALLBACK_REPLY, bookingRef: ctx.bookingRef, toolOutputs };
  }
}
