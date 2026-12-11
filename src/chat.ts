/**
 * One conversation with the shop. UI-agnostic: the CLI (and the tests) supply an `approve` callback.
 *
 * Per turn:
 *   1. run the agent that spoke last, with the full history plus the new user message
 *   2. input guardrail tripped  -> polite refusal, history unchanged
 *   3. output (tone) guardrail tripped -> retry once with a private correction note, keeping all tool results
 *   4. while the run is paused for approval (create/modify/cancel booking) -> ask the customer, approve/reject, resume
 */
import {
  InputGuardrailTripwireTriggered,
  MaxTurnsExceededError,
  OutputGuardrailTripwireTriggered,
  Runner,
  system,
  user,
  type Agent,
  type AgentInputItem,
  type RunResult,
  type RunToolApprovalItem,
} from '@openai/agents';
import type { FloristContext } from './context.js';
import type { FloristAgents } from './agents/index.js';
import { describeApproval } from './tools/booking.js';

export type Approver = (request: { title: string; body: string; toolName: string }) => Promise<boolean>;

export interface TurnEvent {
  kind: 'tool_call' | 'tool_result' | 'handoff' | 'guardrail' | 'approval';
  detail: string;
}

export interface TurnResult {
  agent: string;
  reply: string;
  blocked: boolean;
  events: TurnEvent[];
}

const CORRECTION_PREFIX = '[Shop note, not from the customer]';
const MAX_TURNS = 25;

export class ChatSession {
  history: AgentInputItem[] = [];
  current: Agent<FloristContext>;

  constructor(
    readonly ctx: FloristContext,
    readonly agents: FloristAgents,
    readonly runner: Runner = new Runner(),
  ) {
    this.current = agents.concierge;
  }

  reset(): void {
    this.history = [];
    this.current = this.agents.concierge;
    this.ctx.brief = null;
    this.ctx.customer = null;
    this.ctx.lastFindings = [];
  }

  async send(text: string, approve: Approver): Promise<TurnResult> {
    const events: TurnEvent[] = [];
    const input = [...this.history, user(text)];
    let result: RunResult<FloristContext, Agent<FloristContext, any>>;

    try {
      result = await this.runWithToneRetry(this.current, input, events);
      result = await this.resolveApprovals(result, approve, events);
    } catch (e) {
      if (e instanceof InputGuardrailTripwireTriggered) {
        const info = e.result.output.outputInfo as { isAbusive?: boolean; isInjection?: boolean } | undefined;
        events.push({ kind: 'guardrail', detail: `input blocked: ${JSON.stringify(info)}` });
        const reply = info?.isAbusive
          ? "I'd like to help, but I can't continue with messages like that. If something has gone wrong with an order, tell me and I'll make it right."
          : "I can only help with flowers, gifts and bookings at Bloom & Bough. Is there an occasion I can help you with?";
        return { agent: this.current.name, reply, blocked: true, events };
      }
      if (e instanceof MaxTurnsExceededError) {
        return { agent: this.current.name, reply: 'Sorry, I got stuck working that out. Could you rephrase or give me a bit more detail?', blocked: true, events };
      }
      throw e;
    }

    this.history = result.history.filter((item) => !isCorrectionNote(item));
    this.current = (result.lastAgent as Agent<FloristContext>) ?? this.current;
    collectEvents(result, events);
    return { agent: this.current.name, reply: String(result.finalOutput ?? ''), blocked: false, events };
  }

  private async runWithToneRetry(agent: Agent<FloristContext>, input: AgentInputItem[], events: TurnEvent[]) {
    try {
      return await this.runner.run(agent, input, { context: this.ctx, maxTurns: MAX_TURNS });
    } catch (e) {
      if (!(e instanceof OutputGuardrailTripwireTriggered) || !e.state) throw e;
      const problem = (e.result.output.outputInfo as { problem?: string })?.problem ?? 'tone did not fit the occasion';
      events.push({ kind: 'guardrail', detail: `tone retry: ${problem}` });
      // Keep everything that happened (tool calls, handoffs) and drop only the rejected final reply.
      const kept = dropTrailingAssistantText(e.state.history);
      const note = system(`${CORRECTION_PREFIX} Your draft reply was not sent: ${problem} Write the reply to the customer again.`);
      return await this.runner.run(e.state.currentAgent as Agent<FloristContext>, [...kept, note], { context: this.ctx, maxTurns: MAX_TURNS });
    }
  }

  private async resolveApprovals(
    first: RunResult<FloristContext, Agent<FloristContext, any>>,
    approve: Approver,
    events: TurnEvent[],
  ): Promise<RunResult<FloristContext, Agent<FloristContext, any>>> {
    let result = first;
    while (result.interruptions?.length) {
      for (const item of result.interruptions as RunToolApprovalItem[]) {
        const toolName = item.name ?? (item.rawItem as any).name;
        const args = (item.rawItem as any).arguments ?? '{}';
        const { title, body } = describeApproval(this.ctx, toolName, args);
        const ok = await approve({ title, body, toolName });
        events.push({ kind: 'approval', detail: `${toolName}: ${ok ? 'approved' : 'declined'}` });
        if (ok) result.state.approve(item);
        else result.state.reject(item, { message: 'The customer declined at the confirmation step. Nothing was changed. Ask what they would like to adjust.' });
      }
      result = await this.runner.run(this.current, result.state, { context: this.ctx, maxTurns: MAX_TURNS });
    }
    return result;
  }
}

function isCorrectionNote(item: AgentInputItem): boolean {
  const it = item as any;
  return it.role === 'system' && typeof it.content === 'string' && it.content.startsWith(CORRECTION_PREFIX);
}

function dropTrailingAssistantText(items: AgentInputItem[]): AgentInputItem[] {
  const out = [...items];
  while (out.length && (out[out.length - 1] as any).role === 'assistant') out.pop();
  return out;
}

function collectEvents(result: RunResult<FloristContext, any>, events: TurnEvent[]): void {
  for (const item of result.newItems) {
    const raw = (item as any).rawItem;
    if (item.type === 'tool_call_item') events.push({ kind: 'tool_call', detail: `${raw.name}(${truncate(raw.arguments, 160)})` });
    else if (item.type === 'tool_call_output_item') events.push({ kind: 'tool_result', detail: truncate(JSON.stringify((item as any).output), 220) });
    else if (item.type === 'handoff_output_item') events.push({ kind: 'handoff', detail: `${(item as any).sourceAgent?.name} -> ${(item as any).targetAgent?.name}` });
  }
}

const truncate = (s: string, n: number) => (s && s.length > n ? `${s.slice(0, n)}...` : s);
