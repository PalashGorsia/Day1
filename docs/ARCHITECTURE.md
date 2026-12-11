# Architecture and execution flow

This document answers the core questions: how the LLM talks to tools, how function calling works, how LangGraph runs the agent, how the agent decides and observes, how memory works, and how all the pieces communicate.

---

## 1. The big picture

```
┌──────────────────────────┐   HTTPS + JWT    ┌──────────────────────────────────────────────┐
│  Next.js frontend        │ ───────────────► │  Express backend                             │
│  - chat + agent trace    │  POST message    │  routes → controllers → agent runtime        │
│  - plan tabs             │ ◄─────────────── │                                              │
│  - saved trips           │  SSE events      │  ┌──────────── LangGraph StateGraph ───────┐ │
└──────────────────────────┘                  │  │ loadMemory → understand → agent ⇄ tools │ │
                                              │  │      → budgetCheck → compose            │ │
                                              │  └───────┬──────────────────────┬──────────┘ │
                                              │          │ tool calls           │ LLM calls  │
                                              │   ┌──────▼──────┐        ┌──────▼──────┐     │
                                              │   │ tools/      │        │ OpenAI API  │     │
                                              │   │ services/   │        │ (GPT)       │     │
                                              │   └──────┬──────┘        └─────────────┘     │
                                              └──────────┼───────────────────────────────────┘
                     ┌──────────────┬──────────────┬─────┴────────┬──────────────┐
                     ▼              ▼              ▼              ▼              ▼
               SerpApi /       SerpApi /     Google Places   OpenWeather    PostgreSQL
               Amadeus         Amadeus                                      users, prefs, trips,
               (flights)       (hotels)                                     LangGraph checkpoints
```

The backend uses a layered architecture:

| Layer | Folder | Responsibility |
|---|---|---|
| Routes | `routes/` | URL → controller, auth middleware, validation, rate limits |
| Controllers | `controllers/` | HTTP concerns only: parse input, check ownership, send JSON/SSE |
| Agent | `agents/` | LangGraph state, graph, prompts, runtime |
| Tools | `tools/` | LLM-facing tool definitions: name, description, zod schema |
| Services | `services/` | Business logic and API clients (no HTTP or LLM knowledge) |
| Data | `databases/` | Pool, migrations |

Tools are thin adapters over services. That keeps external-API code testable and reusable outside the agent, for example from a REST endpoint.

---

## 2. How an LLM uses tools (function calling)

An LLM cannot call an API itself. It can only produce text. Function calling is a protocol on top of that:

1. **We describe tools.** Each tool in `backend/src/tools/*.ts` has a `name`, a `description` and a zod `schema`. `model.bindTools(travelTools)` converts them to OpenAI's format:
   ```json
   { "type": "function",
     "function": { "name": "searchFlights",
                   "description": "Search LIVE flight offers ...",
                   "parameters": { "type": "object", "properties": { "originIata": {...}, ... } } } }
   ```
2. **The model chooses.** Given the conversation and these definitions, the model either answers in text **or** returns an assistant message with `tool_calls`:
   ```json
   { "role": "assistant", "content": "",
     "tool_calls": [{ "id": "call_1", "function": { "name": "searchFlights",
                      "arguments": "{\"originIata\":\"DEL\",\"destinationIata\":\"GOI\",...}" } }] }
   ```
   It can request several tools at once (parallel tool calls).
3. **We execute.** LangGraph's `ToolNode` parses the arguments, validates them against the zod schema, runs our function, and wraps the result as a `ToolMessage` (`role: "tool"`, same `tool_call_id`).
4. **The model observes.** We call the model again with the whole history, including tool results. It reads them and decides again: call more tools, or answer.

This loop is the **ReAct pattern** (Reason → Act → Observe → repeat). The tool **description** matters as much as the code: it is the only thing telling the model when a tool is useful. For example, `searchFlights` says "to find cheaper alternatives, call again with maxPrice".

Every tool returns a uniform envelope (`ToolResult` in `types/travel.ts`):
```ts
{ status: 'ok' | 'no_results' | 'unavailable' | 'error', source: 'live_api' | 'estimate' | ..., provider, message?, data? }
```
so the model can always tell real data from a failure.

---

## 3. The LangGraph workflow

File: `backend/src/agents/travelGraph.ts`.

LangGraph models the agent as a **state machine**:
- **State** (`agentState.ts`) is a typed object (messages, requirements, flights, hotels, budget, counters...). Each field has a **reducer** that says how updates merge: `messages` append, offer catalogs merge, everything else replaces.
- **Nodes** are functions `(state) → partial update`.
- **Edges** connect nodes. **Conditional edges** call a routing function that inspects the state and returns the next node's name.

```
START → loadMemory → understand ─┬─(missing info)──► clarify → END
                                 └─(ready)─────────► agent ◄────────────────┐
                                                       │                    │
                          ┌───(tool_calls)─────────────┤                    │
                          ▼                            │                    │
                        tools → observe ───────────────┘(loop)              │
                                                       │                    │
                                     (no tool calls, planning)              │
                                                       ▼                    │
                                                  budgetCheck ──(feedback)──┘
                                                       │ ok / max attempts
                                                       ▼
                                                    compose → END
                   (no tool calls, plain question) → END
```

| Node | Kind | What it does |
|---|---|---|
| `loadMemory` | code | Loads preferences and saved trips from Postgres into `memoryContext`; resets per-turn counters |
| `understand` | LLM, structured output | Extracts intent and requirements (zod `ExtractionSchema`), merges them with previous turns, saves durable preferences, computes `missingFields` |
| `clarify` | LLM | Writes one question asking for the missing details; the turn ends (**human-in-the-loop**) |
| `agent` | LLM + tools | The decision maker. Sees state and tools, returns text or `tool_calls` |
| `tools` | prebuilt `ToolNode` | Executes the requested tools in parallel |
| `observe` | code | Parses tool results into structured state (flights, hotels, places, weather, budget, catalogs); increments `toolIterations` |
| `budgetCheck` | code | Verifies the plan: no budget yet → nudge once; over budget → feedback and loop back (max `AGENT_MAX_BUDGET_OPTIMIZATIONS`) |
| `compose` | LLM, structured output | Generates the day-wise `Itinerary` (zod schema) only from gathered data |

### Controlled execution (why it can't loop forever)
- `toolIterations ≥ AGENT_MAX_TOOL_ITERATIONS` → the agent node calls the model **without tools**, so it must answer.
- `budgetOptimizations ≥ AGENT_MAX_BUDGET_OPTIMIZATIONS` → stop optimising and report "over budget" honestly.
- `recursionLimit: 60` is LangGraph's hard ceiling on graph steps.

---

## 4. How the agent decides what to do next

Nothing in the code says "call flights, then hotels". Decisions come from:
1. **The system prompt** (`prompts.ts → agentSystemPrompt`): the goal, current requirements, memory, what a complete plan needs, and the hard rules (no fabrication, no booking).
2. **The tool descriptions**: what each tool can do.
3. **The observations**: previous tool results in the message history.

A typical run for the Goa example:

| # | Agent decides | Why |
|---|---|---|
| 1 | `understand` finds no departure date → `clarify` asks for it | `findMissingFields` (code guard-rail) |
| 2 | User replies "15 January". `understand` merges it and derives `endDate` | Short-term memory via the checkpointer |
| 3 | Agent calls `searchFlights`, `searchHotels`, `searchPlaces`(beaches), `searchPlaces`(restaurants), `getWeather` **in parallel** | The LLM decides from the prompt and requirements |
| 4 | Agent compares results, calls `calculateBudget(flightId, hotelId)` | It must price the chosen options |
| 5 | Budget is ₹33,400 > ₹30,000. Agent answers, but `budgetCheck` sends it back with feedback | Code verifies; it doesn't trust "I'm done" |
| 6 | Agent calls `searchHotels(maxPricePerNight=1800, sortBy="price")`, then `calculateBudget` again | The LLM chooses **how** to cut cost |
| 7 | Within budget → `compose` → itinerary | |

Each step is streamed to the UI's **Agent trace**.

### Why some logic is code, not LLM
- **Arithmetic** (`budget.service.ts`): deterministic and unit-tested.
- **Prices**: `calculateBudget` receives offer **ids**, then reads the real prices from `state.flightCatalog` / `state.hotelCatalog` via `getCurrentTaskInput()`. A hallucinated id is rejected.
- **Missing-info detection and date arithmetic** (`requirements.ts`): predictable and testable.

The rule of thumb: **the LLM handles judgement, code handles correctness.**

---

## 5. Memory

| Kind | Where | Scope | Used for |
|---|---|---|---|
| **Short-term** | LangGraph `PostgresSaver` checkpoint tables | One conversation (`thread_id` = conversation id) | Full agent state after every node: messages, requirements, tool results. Enables "make the hotel cheaper" follow-ups |
| **Long-term** | `user_preferences`, `trips` tables (`memory.service.ts`) | One user, across conversations | Preferences learned automatically by `understand`; saved itineraries / travel history |

Long-term memory reaches the agent two ways:
1. **Pushed:** `loadMemory` injects a compact summary into every system prompt.
2. **Pulled:** the `recallTrips` tool fetches a saved trip's full details on demand. The user id comes from trusted run config, never from the LLM.

Saving a trip stores the whole `PlanSnapshot` (JSONB), so history stays viewable even after prices change.

---

## 6. Request lifecycle (end to end)

1. The user types a message → `ChatPanel` → `streamMessage()` (`frontend/lib/api.ts`) sends `POST /api/travel/conversations/:id/messages` with `Accept: text/event-stream` and the JWT.
2. `requireAuth` verifies the JWT, `validateBody` validates the message, and the controller checks conversation ownership.
3. `runTurn()` calls `graph.stream({ messages: [HumanMessage] }, { thread_id, streamMode: "updates" })`. The checkpointer loads the existing thread state first.
4. After each node, LangGraph yields `{ nodeName: update }`. `describeUpdate()` turns it into trace events, sent as SSE (`event: tool_call`, `data: {...}`).
5. Nodes call OpenAI (via `@langchain/openai`) and tools call external APIs through services. Each node's output is checkpointed to Postgres.
6. At the end, `getSnapshot()` reads the final state and sends a `final` event with the full `PlanSnapshot`. The UI renders the reply and the plan tabs.
7. "Save itinerary" → `POST /api/travel/trips` → snapshot stored in `trips` → visible in **My trips** and in future memory context.

---

## 7. Data integrity rules (where each is enforced)

| Rule | Enforcement |
|---|---|
| Don't fabricate prices, availability or weather | Services return `unavailable`/`error` envelopes instead of fake data; prompt rule #1; `calculateBudget` looks up real prices by id; `compose` gets only gathered data |
| Distinguish live data from estimates | `source` field on every item; `SourceBadge` in the UI; `dataDisclaimer` in the itinerary |
| Explicit approval before booking | No booking capability exists; prompt rule #3; `openBookingLink()` confirm dialog before leaving to a provider |
| Secrets in env | `config/env.ts` (zod-validated); `.env` git-ignored; logger redacts auth headers |

---

## 8. Testing

`backend/test/`:
- `budget.test.ts`: budget arithmetic, unknown items, over budget.
- `requirements.test.ts`: merging, date derivation, missing-field detection.
- `agentGraph.test.ts`: runs the **real graph** with a scripted fake LLM: clarification, real price lookup, rejected fake ids, the bounded over-budget loop, and the question path. No API keys needed.

The model is injected through `buildTravelGraph({ model })`, which is how the fake LLM gets in.
