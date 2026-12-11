# ✈️ Agentic AI Travel Planner

An AI travel agent that turns a request like:

> "I want to travel from Delhi to Goa for 5 days with a budget of ₹30,000. I prefer beaches, good food, sightseeing, and affordable hotels."

into a complete, budget-checked, day-wise plan. It uses **OpenAI tool calling** and a **LangGraph** workflow, with **live** flight, hotel, places and weather data. Every number is labelled as **Live API**, **Estimate**, or **Unavailable**.

```
frontend/  Next.js 16 + React 19 + TypeScript   (chat, live agent trace, plan tabs, saved trips)
backend/   Express 5 + TypeScript + LangGraph.js (agent, tools, memory, auth)
           PostgreSQL                           (users, preferences, trips, LangGraph checkpoints)
docs/      ARCHITECTURE.md (how it works)  ·  PHASES.md (phase-by-phase walkthrough)
```

## Quick start

### 1. Prerequisites
- Node.js 20+ (tested on 24)
- PostgreSQL 14+ (local install **or** `docker compose up -d db`)
- An OpenAI API key (required)
- Optional data keys: SerpApi (flights + hotels), Google Places, OpenWeather

### 2. Database
Pick one:
```bash
# A) Docker: Postgres on localhost:5433
docker compose up -d db

# B) Existing local Postgres
sudo -u postgres psql -c "CREATE USER travel WITH PASSWORD 'travel';"
sudo -u postgres psql -c "CREATE DATABASE travel_planner OWNER travel;"
#   then use DATABASE_URL=postgres://travel:travel@localhost:5432/travel_planner
```
The tables are created automatically on first start: our migrations plus LangGraph's checkpoint tables.

### 3. Backend
```bash
cd backend
cp .env.example .env          # fill in OPENAI_API_KEY, JWT_SECRET, DATABASE_URL, optional data keys
npm install
npm run dev                   # http://localhost:4000  (GET /api/health shows which providers are live)
npm test                      # 16 unit + graph-flow tests (no API keys needed)
```

### 4. Frontend
```bash
cd frontend
cp .env.example .env.local    # NEXT_PUBLIC_API_URL=http://localhost:4000
npm install
npm run dev                   # http://localhost:3005
```
Create an account, then type a trip request. Open **Agent trace** to watch the agent think.

### 5. Everything in Docker
```bash
cp backend/.env.example backend/.env   # fill it in
docker compose up --build              # UI :3000, API :4000, DB :5433
```

## API keys and data providers

| Data | Provider | Env var | Without a key |
|---|---|---|---|
| LLM | OpenAI (`OPENAI_MODEL`, default `gpt-6-luna`) | `OPENAI_API_KEY` | **required** |
| Flights | SerpApi Google Flights *(default)* or Amadeus Enterprise | `SERPAPI_API_KEY` / `AMADEUS_*` | tool returns `unavailable` |
| Hotels | SerpApi Google Hotels *(default)* or Amadeus Enterprise | same | tool returns `unavailable` |
| Places | Google Places API (New): Text Search | `GOOGLE_PLACES_API_KEY` | tool returns `unavailable` |
| Weather | OpenWeather 5-day forecast | `OPENWEATHER_API_KEY` | tool returns `unavailable` |

> **About Amadeus:** Amadeus shut down its *Self-Service* developer portal and keys on **17 July 2026**. Only Enterprise access remains. The Amadeus provider is fully implemented (`FLIGHT_PROVIDER=amadeus`, `HOTEL_PROVIDER=amadeus`) for anyone with Enterprise credentials. SerpApi is the default because self-serve keys are still available.

**No fabricated data.** When a provider is missing or fails, the agent is told so and must say so too. The budget then shows that line as *unknown* and labels the total as a lower bound.

## REST API (all `/api/travel/*` routes need `Authorization: Bearer <jwt>`)

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/auth/register`, `/api/auth/login` | Get a JWT |
| GET | `/api/auth/me` | Current user |
| GET | `/api/health` | Status + which data providers are configured |
| POST | `/api/travel/plan` | One-shot: new conversation + first message (JSON) |
| POST/GET | `/api/travel/conversations` | Create / list conversations (= LangGraph threads) |
| GET/DELETE | `/api/travel/conversations/:id` | Messages + current plan snapshot / delete |
| POST | `/api/travel/conversations/:id/messages` | Send a message. `Accept: text/event-stream` streams agent trace events (SSE); otherwise returns JSON |
| POST/GET | `/api/travel/trips` | Save the current itinerary / list travel history |
| GET/PATCH/DELETE | `/api/travel/trips/:id` | View / change status / delete a saved trip |
| GET/PUT | `/api/travel/preferences`, DELETE `/api/travel/preferences/:key` | Long-term preferences |

## Safety rules built in
- Tool selection is done by the LLM. Code enforces only guard-rails: loop limits, a budget check, and missing-info clarification.
- `calculateBudget` looks up the **real** price for a flight or hotel id from agent state, so the LLM cannot slip in a made-up price.
- The weather tool never fills dates beyond the forecast window.
- **No booking or payment exists in the system.** Provider links open only after an explicit confirmation dialog.
- Secrets live only in env vars. Passwords are bcrypt-hashed. All SQL is parameterised. Agent endpoints are rate-limited.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for how everything fits together.
