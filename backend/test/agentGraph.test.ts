/**
 * Integration tests for the LangGraph workflow using a scripted fake LLM.
 * They exercise the real graph, ToolNode, tools, observe/budget loops and
 * routing, without calling OpenAI or any travel API.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AIMessage, HumanMessage, type BaseMessage } from '@langchain/core/messages';

// Env must be set BEFORE src modules load (they validate env on import).
Object.assign(process.env, {
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  DATABASE_URL: 'postgres://unused:unused@127.0.0.1:1/unused',
  JWT_SECRET: 'test-secret-test-secret',
  OPENAI_API_KEY: 'sk-test',
  SERPAPI_API_KEY: '',
  AGENT_MAX_BUDGET_OPTIMIZATIONS: '2',
});

const future = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

function extraction(overrides: Record<string, unknown> = {}) {
  return {
    intent: 'plan_trip',
    resetPlan: false,
    requirements: {
      origin: 'Delhi', originIata: 'DEL', destination: 'Goa', destinationIata: 'GOI',
      startDate: future(30), endDate: null, durationDays: 5, travellers: 1, budget: 30000, currency: 'INR',
      travelStyle: 'budget', interests: ['beaches'], hotelPreferences: null, foodPreferences: null, notes: null,
      ...overrides,
    },
    preferencesToRemember: [],
    assumptions: [],
  };
}

const itinerary = {
  title: 'Goa', summary: 's', destination: 'Goa', startDate: null, endDate: null, travellers: 1,
  recommendedFlightId: null, recommendedHotelId: null, days: [], tips: [], dataDisclaimer: 'd',
};

/** Fake ChatOpenAI: returns scripted responses in order. */
function fakeModel(script: { structured: unknown[]; chat: AIMessage[] }) {
  const next = <T>(q: T[], what: string): T => {
    const v = q.shift();
    if (v === undefined) throw new Error(`Fake model ran out of scripted ${what} responses`);
    return v;
  };
  const model = {
    withStructuredOutput: () => ({ invoke: async () => next(script.structured, 'structured') }),
    bindTools: () => ({ invoke: async () => next(script.chat, 'chat') }),
    invoke: async () => next(script.chat, 'chat'),
  };
  return () => model as never;
}

const budgetCall = (id: string, args: Record<string, unknown> = {}) =>
  new AIMessage({
    content: '',
    tool_calls: [{
      id, name: 'calculateBudget', type: 'tool_call',
      args: { flightOptionId: null, hotelOptionId: null, travelStyle: 'budget', foodPerPersonPerDay: null,
        localTransportPerDay: null, activitiesPerPersonPerDay: null, ...args },
    }],
  });

test('missing departure date routes to clarification and stops', async () => {
  const { buildTravelGraph } = await import('../src/agents/travelGraph');
  const graph = buildTravelGraph({
    model: fakeModel({ structured: [extraction({ startDate: null })], chat: [new AIMessage('When do you want to leave?')] }),
  });
  const out = await graph.invoke({ messages: [new HumanMessage('Delhi to Goa, 5 days, 30000')] });
  assert.equal(out.status, 'needs_clarification');
  assert.deepEqual(out.missingFields, ['departure date']);
  assert.equal(out.clarificationQuestion, 'When do you want to leave?');
});

test('budget tool reads the REAL price from state and plan completes within budget', async () => {
  const { buildTravelGraph } = await import('../src/agents/travelGraph');
  const flight = {
    id: 'f1', provider: 'test', inbound: null, totalPrice: 9000, currency: 'INR', travellers: 1, priceNote: 'p', source: 'live_api',
    outbound: { airline: 'TestAir', flightNumbers: ['TA1'], departureAirport: 'DEL', departureTime: 't', arrivalAirport: 'GOI', arrivalTime: 't', durationMinutes: 150, stops: 0 },
  };
  const graph = buildTravelGraph({
    model: fakeModel({
      structured: [extraction(), itinerary],
      chat: [budgetCall('c1', { flightOptionId: 'f1' }), new AIMessage('Here is your plan.')],
    }),
  });
  const out = await graph.invoke({ messages: [new HumanMessage('plan it')], flightCatalog: { f1: flight as never } });
  assert.equal(out.status, 'complete');
  assert.equal(out.budget?.items.find((i) => i.category === 'flights')?.amount, 9000);
  assert.equal(out.budget?.withinBudget, true);
  assert.ok(out.itinerary);
});

test('unknown offer ids are rejected instead of trusted', async () => {
  const { buildTravelGraph } = await import('../src/agents/travelGraph');
  const graph = buildTravelGraph({
    model: fakeModel({
      structured: [extraction(), itinerary],
      // invalid id → error; then valid recalculation; then final answer
      chat: [budgetCall('c1', { flightOptionId: 'made-up' }), budgetCall('c2'), new AIMessage('done')],
    }),
  });
  const out = await graph.invoke({ messages: [new HumanMessage('plan it')] });
  const toolMsgs = out.messages.filter((m: BaseMessage) => m.getType() === 'tool');
  assert.match(String(toolMsgs[0]!.content), /Unknown flightOptionId/);
  assert.equal(out.status, 'complete');
});

test('over budget: agent is sent back to optimise, then reports honestly after max attempts', async () => {
  const { buildTravelGraph } = await import('../src/agents/travelGraph');
  const graph = buildTravelGraph({
    model: fakeModel({
      structured: [extraction({ budget: 5000 }), itinerary],
      chat: [
        budgetCall('c1'), new AIMessage('Plan ready'), // 1st attempt → over budget
        budgetCall('c2'), new AIMessage('Still pricey'), // after feedback #1
        new AIMessage('Cannot get under budget; increase it?'), // after feedback #2
      ],
    }),
  });
  const out = await graph.invoke({ messages: [new HumanMessage('plan it')] });
  const feedback = out.messages.filter((m: BaseMessage) => m.getType() === 'system');
  assert.equal(feedback.length, 2);
  assert.equal(out.budgetOptimizations, 2);
  assert.equal(out.status, 'over_budget');
  assert.equal(out.budget?.withinBudget, false);
  assert.equal(out.budget?.items.find((i) => i.category === 'flights')?.amount, null); // never invented
  assert.ok(out.itinerary);
});

test('questions are answered without the planning/budget loop', async () => {
  const { buildTravelGraph } = await import('../src/agents/travelGraph');
  const graph = buildTravelGraph({
    model: fakeModel({ structured: [{ ...extraction(), intent: 'question' }], chat: [new AIMessage('Goa is great in winter.')] }),
  });
  const out = await graph.invoke({ messages: [new HumanMessage('Is Goa good in winter?')] });
  assert.equal(out.status, 'answered');
  assert.equal(out.itinerary, null);
});
