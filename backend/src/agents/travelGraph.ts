/**
 * The agent workflow as a LangGraph StateGraph.
 *
 *            START
 *              │
 *         loadMemory            (long-term memory from Postgres, reset per-turn counters)
 *              │
 *          understand           (LLM structured output → requirements, intent, missing fields)
 *              │
 *     ┌────────┴─────────┐  routeAfterUnderstand
 *  clarify             agent  ◄──────────────┐   (LLM with bound tools decides next action)
 *     │                  │                   │
 *    END     routeAfterAgent                 │
 *        ┌───────┼──────────────┐            │
 *      tools  budgetCheck      END(question) │
 *        │       │                           │
 *     observe    ├── needs budget / over budget ──┘   (feedback message → agent tries again)
 *        │       │
 *        └──► agent
 *                └── ok / attempts exhausted ──► compose ──► END
 *
 * - Tool SELECTION is done by the LLM (tool calling), not by code.
 * - Code only enforces guard-rails: missing info → ask user; loop limits;
 *   budget verification feedback. That is "controlled autonomy".
 */
import { END, START, StateGraph, type BaseCheckpointSaver } from '@langchain/langgraph';
import { ToolNode } from '@langchain/langgraph/prebuilt';
import { AIMessage, HumanMessage, SystemMessage, type BaseMessage } from '@langchain/core/messages';
import type { RunnableConfig } from '@langchain/core/runnables';
import { env } from '../config/env';
import type { ChatOpenAI } from '@langchain/openai';
import { getChatModel } from '../services/openai.service';
import { buildMemoryContext, upsertPreferences } from '../services/memory.service';
import { travelTools } from '../tools';
import { ItinerarySchema, type FlightOption, type HotelOption, type PlaceResult, type ToolResult } from '../types/travel';
import { TravelState, type TravelStateType, type TravelStateUpdate } from './agentState';
import {
  ITINERARY_SYSTEM_PROMPT,
  agentSystemPrompt,
  budgetMissingFeedback,
  clarificationPrompt,
  extractionPrompt,
  overBudgetFeedback,
  todayString,
} from './prompts';
import { ExtractionSchema, findMissingFields, mergeRequirements } from './requirements';
import { logger } from '../utils/logger';

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

const isAI = (m: BaseMessage): m is AIMessage => m.getType() === 'ai';

/**
 * Keep the prompt small: last ~`max` messages, but always starting at a human
 * message so we never cut between an AI tool_call and its ToolMessage result
 * (OpenAI rejects orphaned tool results).
 */
export function recentMessages(messages: BaseMessage[], max = 40): BaseMessage[] {
  if (messages.length <= max) return messages;
  let start = messages.length - max;
  while (start < messages.length && messages[start]!.getType() !== 'human') start++;
  return messages.slice(start);
}

function textOf(m: BaseMessage | undefined): string {
  if (!m) return '';
  if (typeof m.content === 'string') return m.content;
  return m.content.map((c) => ('text' in c && typeof c.text === 'string' ? c.text : '')).join('');
}

/* ------------------------------------------------------------------ */
/* Nodes                                                               */
/* ------------------------------------------------------------------ */

/** 1. Load long-term memory and reset per-turn loop counters. */
async function loadMemory(state: TravelStateType): Promise<TravelStateUpdate> {
  const memoryContext = state.userId ? await buildMemoryContext(state.userId) : '';
  return {
    memoryContext,
    toolIterations: 0,
    budgetOptimizations: 0,
    budgetNudged: false,
    clarificationQuestion: null,
  };
}

/** 2. Understand the request: structured extraction with the LLM. */
const understand = (getModel: ModelFactory) => async (state: TravelStateType): Promise<TravelStateUpdate> => {
  const extractor = getModel().withStructuredOutput(ExtractionSchema, { name: 'extract_trip_requirements' });
  const extraction = await extractor.invoke([
    new SystemMessage(extractionPrompt(state)),
    ...recentMessages(state.messages, 12).filter((m) => m.getType() === 'human' || (isAI(m) && !m.tool_calls?.length)),
  ]);

  const { requirements, assumptions } = mergeRequirements(state.requirements, extraction.requirements, {
    reset: extraction.resetPlan,
    defaultCurrency: env.DEFAULT_CURRENCY,
  });

  // Long-term memory write: durable preferences detected in this message.
  if (state.userId && extraction.preferencesToRemember.length) {
    await upsertPreferences(
      state.userId,
      Object.fromEntries(extraction.preferencesToRemember.map((p) => [p.key, p.value])),
    ).catch((err) => logger.warn({ err }, 'Failed to save preferences'));
  }

  const planning = extraction.intent === 'plan_trip' || extraction.intent === 'modify_plan';
  const missingFields = planning ? findMissingFields(requirements, todayString()) : [];

  const update: TravelStateUpdate = {
    intent: extraction.intent,
    requirements,
    assumptions: [...extraction.assumptions, ...assumptions],
    missingFields,
    status: planning ? (missingFields.length ? 'needs_clarification' : 'planning') : 'answered',
  };

  if (planning) update.budget = null; // force a fresh calculation for this plan
  if (extraction.resetPlan) {
    Object.assign(update, { flights: null, hotels: null, places: null, weather: null, itinerary: null });
  }
  return update;
};

/** 3a. Human-in-the-loop: ask for missing information, then stop this turn. */
const clarify = (getModel: ModelFactory) => async (state: TravelStateType): Promise<TravelStateUpdate> => {
  const res = await getModel().invoke([
    new SystemMessage(clarificationPrompt(state.missingFields, state)),
    ...recentMessages(state.messages, 6).filter((m) => m.getType() === 'human'),
  ]);
  const question = textOf(res);
  return { clarificationQuestion: question, messages: [new AIMessage(question)], status: 'needs_clarification' };
};

/** 3b. The reasoning step: the LLM sees state + tools and DECIDES what to do next. */
const agent = (getModel: ModelFactory) => async (state: TravelStateType, config?: RunnableConfig): Promise<TravelStateUpdate> => {
  const toolsDisabled = state.toolIterations >= env.AGENT_MAX_TOOL_ITERATIONS;
  const model = getModel();
  // bindTools() attaches the JSON-schema definitions of our tools to every request.
  const runnable = toolsDisabled ? model : model.bindTools(travelTools);

  const response = await runnable.invoke(
    [new SystemMessage(agentSystemPrompt(state, toolsDisabled)), ...recentMessages(state.messages)],
    config,
  );
  return { messages: [response] };
};

/** 4. Execute the tool calls the LLM requested (prebuilt ToolNode runs them in parallel). */
const tools = new ToolNode(travelTools, { handleToolErrors: true });

/**
 * 5. Observe: parse the tool results and record them in structured state
 *    (for the UI, for calculateBudget lookups and for later turns).
 */
function observe(state: TravelStateType): TravelStateUpdate {
  const msgs = state.messages;
  let aiIndex = msgs.length - 1;
  while (aiIndex >= 0 && !(isAI(msgs[aiIndex]!) && (msgs[aiIndex] as AIMessage).tool_calls?.length)) aiIndex--;
  if (aiIndex < 0) return { toolIterations: state.toolIterations + 1 };

  const calls = new Map(((msgs[aiIndex] as AIMessage).tool_calls ?? []).map((c) => [c.id, c]));
  const update: TravelStateUpdate = { toolIterations: state.toolIterations + 1 };
  const places: Record<string, ToolResult<PlaceResult[]>> = {};
  const flightCatalog: Record<string, FlightOption> = {};
  const hotelCatalog: Record<string, HotelOption> = {};

  for (const m of msgs.slice(aiIndex + 1)) {
    if (m.getType() !== 'tool') continue;
    const call = calls.get((m as unknown as { tool_call_id: string }).tool_call_id);
    if (!call) continue;
    let result: ToolResult<unknown>;
    try {
      result = JSON.parse(textOf(m));
    } catch {
      continue; // e.g. a ToolNode error string
    }

    switch (call.name) {
      case 'searchFlights': {
        const r = result as ToolResult<FlightOption[]>;
        update.flights = r;
        for (const f of r.data ?? []) flightCatalog[f.id] = f;
        break;
      }
      case 'searchHotels': {
        const r = result as ToolResult<HotelOption[]>;
        update.hotels = r;
        for (const h of r.data ?? []) hotelCatalog[h.id] = h;
        break;
      }
      case 'searchPlaces':
        places[String(call.args.category ?? 'places').toLowerCase()] = result as ToolResult<PlaceResult[]>;
        break;
      case 'getWeather':
        update.weather = result as TravelStateType['weather'];
        break;
      case 'calculateBudget':
        if (result.status === 'ok') update.budget = result.data as TravelStateType['budget'];
        break;
    }
  }
  if (Object.keys(places).length) update.places = places;
  if (Object.keys(flightCatalog).length) update.flightCatalog = flightCatalog;
  if (Object.keys(hotelCatalog).length) update.hotelCatalog = hotelCatalog;
  return update;
}

/**
 * 6. Budget verification — the decision loop.
 * The agent claims it is finished; we verify the budget and, if needed, send it
 * back with feedback. The LLM still decides HOW to find cheaper options.
 */
function budgetCheck(state: TravelStateType): TravelStateUpdate {
  const b = state.budget;
  if (!b) {
    return state.budgetNudged ? {} : { budgetNudged: true, messages: [new SystemMessage(budgetMissingFeedback())] };
  }
  if (b.withinBudget === false && b.budgetLimit !== null) {
    if (state.budgetOptimizations < env.AGENT_MAX_BUDGET_OPTIMIZATIONS) {
      const attempt = state.budgetOptimizations + 1;
      return {
        budgetOptimizations: attempt,
        messages: [new SystemMessage(overBudgetFeedback(b.total, b.budgetLimit, b.currency, attempt, env.AGENT_MAX_BUDGET_OPTIMIZATIONS))],
      };
    }
    return { status: 'over_budget' };
  }
  return {};
}

/** 7. Compose the day-wise itinerary with structured output. */
const compose = (getModel: ModelFactory) => async (state: TravelStateType): Promise<TravelStateUpdate> => {
  const b = state.budget;
  const flight = b?.selectedFlightId ? state.flightCatalog[b.selectedFlightId] : undefined;
  const hotel = b?.selectedHotelId ? state.hotelCatalog[b.selectedHotelId] : undefined;
  const lastAnswer = [...state.messages].reverse().find((m) => isAI(m) && !(m as AIMessage).tool_calls?.length);

  const context = {
    requirements: state.requirements,
    selectedFlight: flight ?? null,
    flightDataStatus: state.flights ? { status: state.flights.status, message: state.flights.message } : 'not searched',
    selectedHotel: hotel ?? null,
    hotelDataStatus: state.hotels ? { status: state.hotels.status, message: state.hotels.message } : 'not searched',
    places: Object.fromEntries(
      Object.entries(state.places).map(([cat, r]) => [
        cat,
        r.status === 'ok' ? (r.data ?? []).map((p) => ({ name: p.name, rating: p.rating, address: p.address, summary: p.summary })) : r.message,
      ]),
    ),
    weather: state.weather?.data ?? state.weather?.message ?? 'not requested',
    budget: b ? { total: b.total, limit: b.budgetLimit, withinBudget: b.withinBudget, items: b.items } : null,
    agentSummary: textOf(lastAnswer),
  };

  const composer = getModel().withStructuredOutput(ItinerarySchema, { name: 'compose_itinerary' });
  const itinerary = await composer.invoke([
    new SystemMessage(ITINERARY_SYSTEM_PROMPT),
    new HumanMessage(`Create the itinerary from this data:\n${JSON.stringify(context)}`),
  ]);

  return { itinerary, status: b?.withinBudget === false ? 'over_budget' : 'complete' };
};

/* ------------------------------------------------------------------ */
/* Conditional edges (routing functions)                               */
/* ------------------------------------------------------------------ */

function routeAfterUnderstand(state: TravelStateType): 'clarify' | 'agent' | typeof END {
  if (state.missingFields.length) return 'clarify';
  return 'agent';
}

function routeAfterAgent(state: TravelStateType): 'tools' | 'budgetCheck' | typeof END {
  const last = state.messages[state.messages.length - 1];
  if (last && isAI(last) && last.tool_calls?.length) return 'tools'; // the LLM asked for tools
  if (state.intent === 'plan_trip' || state.intent === 'modify_plan') return 'budgetCheck';
  return END; // plain answer to a question
}

function routeAfterBudgetCheck(state: TravelStateType): 'agent' | 'compose' {
  // If budgetCheck appended a feedback message, the agent must act on it.
  const last = state.messages[state.messages.length - 1];
  return last && last.getType() === 'system' ? 'agent' : 'compose';
}

/* ------------------------------------------------------------------ */
/* Build                                                               */
/* ------------------------------------------------------------------ */

/** Anything that returns a ChatOpenAI-compatible model (injectable for tests). */
export type ModelFactory = () => ChatOpenAI;

export interface BuildOptions {
  checkpointer?: BaseCheckpointSaver;
  model?: ModelFactory;
}

export function buildTravelGraph({ checkpointer, model = getChatModel }: BuildOptions = {}) {
  return new StateGraph(TravelState)
    .addNode('loadMemory', loadMemory)
    .addNode('understand', understand(model))
    .addNode('clarify', clarify(model))
    .addNode('agent', agent(model))
    .addNode('tools', tools)
    .addNode('observe', observe)
    .addNode('budgetCheck', budgetCheck)
    .addNode('compose', compose(model))
    .addEdge(START, 'loadMemory')
    .addEdge('loadMemory', 'understand')
    .addConditionalEdges('understand', routeAfterUnderstand, ['clarify', 'agent', END])
    .addEdge('clarify', END)
    .addConditionalEdges('agent', routeAfterAgent, ['tools', 'budgetCheck', END])
    .addEdge('tools', 'observe')
    .addEdge('observe', 'agent')
    .addConditionalEdges('budgetCheck', routeAfterBudgetCheck, ['agent', 'compose'])
    .addEdge('compose', END)
    .compile({ checkpointer });
}

export type TravelGraph = ReturnType<typeof buildTravelGraph>;
