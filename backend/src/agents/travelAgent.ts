/**
 * Agent runtime: owns the compiled graph + Postgres checkpointer and exposes
 *   - runTurn():     process one user message, streaming trace events
 *   - getSnapshot(): read the persisted plan for a conversation
 *   - getHistory():  chat messages for a conversation
 *
 * thread_id = conversation id. Because the checkpointer stores the state
 * after every node, the next message on the same thread continues with the
 * full context (requirements, previous tool results, chat history).
 */
import { HumanMessage, type AIMessage, type BaseMessage } from '@langchain/core/messages';
import { PostgresSaver } from '@langchain/langgraph-checkpoint-postgres';
import { pool } from '../databases/postgres';
import type { PlanSnapshot, ToolResult } from '../types/travel';
import { buildTravelGraph, type TravelGraph } from './travelGraph';
import type { TravelStateType } from './agentState';
import { logger } from '../utils/logger';

/* ----------------------------- Trace events (sent to the UI) ----------------------------- */

export type AgentEvent =
  | { type: 'step'; node: string; message: string }
  | { type: 'tool_call'; tool: string; args: Record<string, unknown> }
  | { type: 'tool_result'; tool: string; status: string; message: string }
  | { type: 'decision'; message: string }
  | { type: 'final'; snapshot: PlanSnapshot }
  | { type: 'error'; message: string };

let graph: TravelGraph | null = null;

export async function initTravelAgent(): Promise<void> {
  const checkpointer = new PostgresSaver(pool);
  await checkpointer.setup(); // creates LangGraph's checkpoint tables if missing
  graph = buildTravelGraph({ checkpointer });
  logger.info('Travel agent graph compiled with Postgres checkpointer');
}

function getGraph(): TravelGraph {
  if (!graph) throw new Error('Travel agent not initialised. Call initTravelAgent() first.');
  return graph;
}

const config = (conversationId: string, userId: string) => ({
  configurable: { thread_id: conversationId, userId },
  recursionLimit: 60, // hard ceiling on graph steps (defence in depth on top of our own counters)
});

/* ----------------------------- Run one turn ----------------------------- */

export async function runTurn(
  params: { userId: string; conversationId: string; message: string },
  onEvent: (e: AgentEvent) => void,
): Promise<PlanSnapshot> {
  const g = getGraph();
  const cfg = config(params.conversationId, params.userId);

  // streamMode "updates": after each node finishes we receive { nodeName: partialStateUpdate }.
  const stream = await g.stream(
    { messages: [new HumanMessage(params.message)], userId: params.userId },
    { ...cfg, streamMode: 'updates' },
  );

  for await (const chunk of stream) {
    for (const [node, update] of Object.entries(chunk as Record<string, Partial<TravelStateType> | undefined>)) {
      for (const e of describeUpdate(node, update ?? {})) onEvent(e);
    }
  }

  const snapshot = await getSnapshot(params.conversationId, params.userId);
  onEvent({ type: 'final', snapshot });
  return snapshot;
}

/** Translate raw node updates into human-readable trace events. */
function describeUpdate(node: string, u: Partial<TravelStateType>): AgentEvent[] {
  const events: AgentEvent[] = [];
  switch (node) {
    case 'loadMemory':
      events.push({ type: 'step', node, message: 'Loaded long-term memory (preferences & past trips)' });
      break;
    case 'understand': {
      const r = u.requirements ?? {};
      events.push({
        type: 'step',
        node,
        message: `Intent: ${u.intent}. Understood: ${[r.origin, r.destination].filter(Boolean).join(' → ') || '—'}` +
          `${r.startDate ? `, ${r.startDate}` : ''}${r.durationDays ? `, ${r.durationDays} days` : ''}` +
          `${r.travellers ? `, ${r.travellers} traveller(s)` : ''}${r.budget ? `, budget ${r.currency} ${r.budget}` : ''}`,
      });
      if (u.missingFields?.length) events.push({ type: 'decision', message: `Missing info: ${u.missingFields.join(', ')} → ask the user` });
      break;
    }
    case 'clarify':
      events.push({ type: 'step', node, message: 'Asked the user for missing details' });
      break;
    case 'agent': {
      const msg = u.messages?.[u.messages.length - 1] as AIMessage | undefined;
      if (msg?.tool_calls?.length) {
        events.push({ type: 'decision', message: `Agent decided to call ${msg.tool_calls.map((c) => c.name).join(', ')}` });
        for (const c of msg.tool_calls) events.push({ type: 'tool_call', tool: c.name, args: c.args });
      } else {
        events.push({ type: 'decision', message: 'Agent decided it has enough information and wrote its answer' });
      }
      break;
    }
    case 'tools':
      for (const m of u.messages ?? []) {
        const name = (m as unknown as { name?: string }).name ?? 'tool';
        try {
          const r = JSON.parse(String(m.content)) as ToolResult<unknown>;
          const count = Array.isArray(r.data) ? ` (${r.data.length} results)` : '';
          events.push({ type: 'tool_result', tool: name, status: r.status, message: `${r.provider}: ${r.message ?? r.status}${count}` });
        } catch {
          events.push({ type: 'tool_result', tool: name, status: 'error', message: String(m.content).slice(0, 200) });
        }
      }
      break;
    case 'observe':
      if (u.budget) {
        events.push({
          type: 'step',
          node,
          message: `Budget: ${u.budget.currency} ${u.budget.total} vs limit ${u.budget.budgetLimit ?? 'n/a'} → ${
            u.budget.withinBudget === false ? 'OVER budget' : u.budget.withinBudget ? 'within budget' : 'no limit'
          }`,
        });
      }
      break;
    case 'budgetCheck': {
      const fb = u.messages?.[0];
      if (fb) events.push({ type: 'decision', message: String(fb.content).split('\n')[0]!.replace('[budget-check] ', 'Budget check: ') });
      else if (u.status === 'over_budget') events.push({ type: 'decision', message: 'Still over budget after max optimisation attempts → report honestly' });
      else events.push({ type: 'decision', message: 'Budget check passed' });
      break;
    }
    case 'compose':
      events.push({ type: 'step', node, message: 'Generated the day-wise itinerary' });
      break;
  }
  return events;
}

/* ----------------------------- Read state ----------------------------- */

function lastAssistantText(messages: BaseMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.getType() === 'human') break;
    if (m.getType() === 'ai' && !(m as AIMessage).tool_calls?.length && m.content) return String(m.content);
  }
  return '';
}

export async function getSnapshot(conversationId: string, userId: string): Promise<PlanSnapshot> {
  const state = (await getGraph().getState(config(conversationId, userId))).values as Partial<TravelStateType>;
  return {
    conversationId,
    status: state.status ?? 'idle',
    reply: lastAssistantText(state.messages ?? []),
    clarificationQuestion: state.clarificationQuestion ?? null,
    requirements: state.requirements ?? {},
    missingFields: state.missingFields ?? [],
    assumptions: state.assumptions ?? [],
    flights: state.flights ?? null,
    hotels: state.hotels ?? null,
    places: state.places ?? {},
    weather: state.weather ?? null,
    budget: state.budget ?? null,
    itinerary: state.itinerary ?? null,
  };
}

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

/** Only user messages and final assistant answers (hide tool plumbing & internal feedback). */
export async function getHistory(conversationId: string, userId: string): Promise<ChatMessage[]> {
  const state = (await getGraph().getState(config(conversationId, userId))).values as Partial<TravelStateType>;
  return (state.messages ?? [])
    .filter((m) => m.getType() === 'human' || (m.getType() === 'ai' && !(m as AIMessage).tool_calls?.length && m.content))
    .map((m) => ({ role: m.getType() === 'human' ? 'user' : 'assistant', content: String(m.content) }));
}
