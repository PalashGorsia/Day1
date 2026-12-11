# Phase-by-phase walkthrough

The project is complete, but it is organised so you can study (or rebuild) it one phase at a time. Each phase lists the files to read, the key ideas, and how to verify it.

---

## Phase 1: Basic setup

**Files**
- `backend/package.json`, `backend/tsconfig.json`: TypeScript compiled to CommonJS (`module: NodeNext`), with `tsx` for dev and tests.
- `backend/src/config/env.ts`: every setting validated with zod at start-up. A missing `OPENAI_API_KEY` stops the app with a clear message.
- `backend/src/databases/postgres.ts`: one shared `pg` Pool and a typed `query()` helper (always parameterised).
- `backend/src/databases/migrate.ts` + `migrations/001_init.sql`: tiny migration runner, run on boot.
- `backend/src/services/openai.service.ts`: the `ChatOpenAI` factory.
- `backend/src/app.ts`: Express app (helmet, CORS, JSON limit, routes, error handler).
- `backend/src/bootstrap.ts`: start order: verify DB → migrate → compile the agent → listen. Handles graceful shutdown.
- `backend/src/middleware/errorHandler.ts`, `utils/errors.ts`: typed errors become consistent JSON.
- `POST /api/travel/plan`: the initial planning endpoint.

**Verify:** `npm run dev`, then `curl localhost:4000/api/health`.

---

## Phase 2: Basic AI travel planner

**Files**
- `agents/requirements.ts`: `ExtractionSchema` (zod) used with `model.withStructuredOutput()`. The LLM returns **typed JSON** (origin, destination, dates, budget, interests...), not prose. `mergeRequirements()` and `findMissingFields()` are pure, tested functions.
- `agents/prompts.ts → extractionPrompt`: resolves "next Friday" using today's date and maps ₹30,000 → `budget: 30000, currency: "INR"`.
- `services/budget.service.ts`: deterministic cost calculation.
- `types/travel.ts → ItinerarySchema`: structured itinerary output.

**Key idea:** *structured output* means the model fills a JSON Schema, so the app gets data it can validate instead of text it would have to parse.

**Verify:** `npm test` (`requirements.test.ts`, `budget.test.ts`).

---

## Phase 3: Tool calling

**Files**
- `services/flight.service.ts`, `hotel.service.ts`: provider strategy (SerpApi or Amadeus), normalised to `FlightOption` / `HotelOption`.
- `services/places.service.ts`: Google Places Text Search with a field mask (pay only for fields used).
- `services/weather.service.ts`: geocode + 5-day forecast, aggregated per local day; reports dates without a forecast.
- `tools/*.ts`: `tool(fn, { name, description, schema })` for each capability. `tools/index.ts` exports the list given to the LLM.
- `utils/http.ts`: timeout + error normalisation for every external call.

**Key idea:** a tool = **description** (when to use it) + **schema** (how to call it) + **function** (what happens). The model only ever sees the first two.

**Verify:** print the generated OpenAI schemas:
```bash
cd backend && DATABASE_URL=x JWT_SECRET=xxxxxxxxxxxxxxxx OPENAI_API_KEY=x npx tsx -e \
 'import {convertToOpenAITool} from "@langchain/core/utils/function_calling"; import {travelTools} from "./src/tools"; console.log(JSON.stringify(travelTools.map(t=>convertToOpenAITool(t)),null,2))'
```

---

## Phase 4: Agentic AI (LangGraph)

**Files**
- `agents/agentState.ts`: the `Annotation.Root` state with reducers.
- `agents/travelGraph.ts`: nodes, conditional edges, loops (see the diagram at the top of the file).
- `agents/travelAgent.ts`: compiles the graph with the checkpointer; streams node updates as trace events.
- `tools/budgetTool.ts`: reads the real offer prices from graph state with `getCurrentTaskInput()`.

**Key ideas**
- **Dynamic tool selection:** `model.bindTools(travelTools)`, and the LLM picks.
- **Conditional workflow:** `routeAfterUnderstand`, `routeAfterAgent`, `routeAfterBudgetCheck`.
- **Decision loop:** `budgetCheck` verifies and sends feedback; the LLM decides how to find cheaper options.
- **Bounded autonomy:** iteration counters + `recursionLimit`.

**Verify:** `npm test` → `agentGraph.test.ts` drives the real graph with a scripted LLM through every branch.

---

## Phase 5: Memory

**Files**
- `agents/travelAgent.ts → initTravelAgent`: `PostgresSaver` = short-term memory per conversation thread.
- `services/memory.service.ts`: preferences, conversations, trips; `buildMemoryContext()` for the prompt.
- `agents/travelGraph.ts → loadMemory / understand`: read memory at the start of a turn; write learned preferences.
- `tools/memoryTool.ts`: `recallTrips` for on-demand history lookups.

**Verify:** plan a trip, save it, start a **new** conversation and ask *"What did my Goa trip cost?"*. The agent calls `recallTrips`.

---

## Phase 6: Frontend, auth and deployment

**Files**
- `backend/src/services/auth.service.ts`, `middleware/auth.ts`, `routes/auth.routes.ts`: bcrypt + JWT.
- `frontend/lib/api.ts`: typed client + SSE stream reader (`fetch` + `ReadableStream`, since `EventSource` can't POST).
- `frontend/lib/auth.tsx`: auth context + `useRequireAuth`.
- `frontend/app/page.tsx`: planner (sidebar | chat + trace | plan tabs).
- `frontend/components/plan/*`: itinerary, budget, flights, hotels, places, weather views with source badges.
- `frontend/app/trips/*`: travel history and remembered preferences.
- `backend/Dockerfile`, `frontend/Dockerfile` (Next.js standalone), `docker-compose.yml`.

**Deploying to the cloud** (for example Render, Railway, Fly.io or a VM):
1. Provision managed PostgreSQL and set `DATABASE_URL`.
2. Deploy `backend/` with all env vars; set `CORS_ORIGIN` to the frontend URL.
3. Build `frontend/` with `NEXT_PUBLIC_API_URL` set to the backend URL.
4. Use HTTPS, a strong `JWT_SECRET`, and spending limits on your OpenAI/SerpApi/Google keys.

---

## Ideas for next steps
- Token-level streaming of the final answer (`streamMode: "messages"`).
- Interactive interrupts (`interrupt()`) to let the user pick a flight before the budget runs.
- Multi-city trips; train/bus providers; currency conversion with a live FX API.
- An httpOnly-cookie session instead of localStorage tokens; refresh tokens.
- LangSmith tracing for debugging agent runs.
