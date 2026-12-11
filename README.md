# Reusable AI Booking Agent — Clinic & Florist

One AI agent that takes bookings and orders through natural conversation for several businesses:

- **Clinic:** finds doctors by speciality, checks availability, collects patient details and books appointments.
- **Florist:** searches flowers, checks stock and prices, collects delivery details, calculates totals and places orders.

The user never picks a business. The agent works out from what they say whether they need the clinic or the florist. If it can't tell ("I need something for tomorrow"), it asks. Once the intent is clear it acts as that business: it takes on that business's persona, follows its rules and uses its tools. It can move between businesses in the same conversation, for example booking a doctor and then ordering flowers.

The LLM (Claude, via the official Anthropic SDK and tool calling) decides which tools to call and when. The conversation flow is not hard-coded. Every fact the agent states about availability, prices or confirmations comes from a backend backed by SQLite.

---

## Quick start

Requirements: **Node.js 22.13 or later** (built-in `node:sqlite`, no native build). Developed on Node 24.

```bash
npm install
npm start                   # http://localhost:3000 — runs in local mode if no API key is set
```

To use Claude, run `cp .env.example .env` and set `ANTHROPIC_API_KEY=...` (or run `ant auth login`), then restart.

Open http://localhost:3000 and just type what you need. The badge at the top shows which business the agent is currently helping with (for example "Helping with: Bloom & Petal Florist · Fern"). It changes when the agent switches. The right-hand panel shows every tool call the agent made, which business it belongs to, its input and the backend's result.

To pin the assistant to one business (a single-business deployment), set `AGENT_ENV=clinic` or open `http://localhost:3000/?env=florist`.

### Two modes

| | **Claude mode** (API key set) | **Local mode** (no key) |
|---|---|---|
| Which business the user needs | Claude, from the conversation (asks when unclear) | Weighted keyword intent per business (`localIntent`); asks when unclear |
| Who decides the next step | Claude, via tool calling | A rule-based planner per business (`environments/<id>/local.js`) |
| Language understanding | Free-form natural language | Keyword and pattern extraction: dates ("tomorrow", "next Monday", "15 Dec"), times, names, phones, date of birth, flowers, quantities ("a dozen"), specialities and symptoms |
| Network / downloads | Anthropic API | None |
| Everything else | Same orchestrator, tools, schema validation, confirmation gate, backend, database and UI | Same |

`LLM_PROVIDER=auto` (the default) uses Claude when credentials exist and local mode otherwise. Force one with `LLM_PROVIDER=anthropic` or `LLM_PROVIDER=local`.

Local mode is a stand-in for the model, not a model. It handles the typical flows well, including details spread over several messages, changing your mind, unavailable items and out-of-scope requests. It does not understand open-ended phrasing the way Claude does, and the florist supports one flower type per order. It works by replacing only the LLM layer: the planner sees the same transcript and tool results Claude would, and can only act through the same tools.

Other ways to run it:

| Command | What it does |
|---|---|
| `npm test` | 62 automated tests (backend, agent orchestration, intent routing, HTTP API, local mode). Needs no API key. |
| `npm run scenarios` | Ten end-to-end conversations with the single auto-detecting agent, checked against the database. Uses Claude if a key is set, otherwise local mode (`LLM_PROVIDER=local npm run scenarios` to force it). Filter with `npm run scenarios -- florist`. |
| `npm run chat` | Chat in the terminal with the same auto-detecting agent (`npm run chat -- florist` pins one business). |
| `npm run dev` | Server with auto-reload. |

### Configuration (`.env`)

| Variable | Default | Purpose |
|---|---|---|
| `LLM_PROVIDER` | `auto` | `auto`, `anthropic` or `local` (see Two modes). |
| `ANTHROPIC_API_KEY` | — | Claude API key. Alternatively, an `ant auth login` profile is picked up automatically. Leave empty for local mode. |
| `ANTHROPIC_MODEL` | `claude-opus-5-5` | Model ID. |
| `ANTHROPIC_EFFORT` | `medium` | Reasoning effort: `low` / `medium` / `high` / `xhigh` / `max`. |
| `ANTHROPIC_FALLBACKS` | `default` | Server-side refusal fallback. If a safety classifier declines, the API retries on a fallback model in the same call. Set to `off` to disable. |
| `AGENT_ENV` | empty | Empty: one assistant for every business, with intent detected per conversation. Set to `clinic` or `florist` to pin the assistant to one business. |
| `PORT` | `3000` | HTTP port. |
| `DATABASE_PATH` | `data/app.db` | SQLite file. |
| `BUSINESS_TIMEZONE` | server timezone | Used to resolve "today" and "tomorrow", opening hours and the same-day cutoff. |

---

## Architecture

```
            Browser chat UI  /  CLI  /  REST clients
                          │
              ┌───────────▼────────────┐
              │  HTTP API (Express)    │  /api/chat, /api/sessions, /api/<env>/...
              └───────────┬────────────┘
   ┌──────────────────────▼──────────────────────────┐
   │ Agent Orchestration Layer   src/core/agent.js   │  environment-agnostic
   │  • LLM ⇄ tool loop (parallel tool calls)        │
   │  • schema validation of every tool input        │
   │  • confirmation gate for state-changing tools   │
   │  • error → graceful reply; step limit           │
   └───┬──────────────┬─────────────────┬────────────┘
       │              │                 │
┌──────▼─────┐ ┌──────▼───────┐ ┌───────▼──────────────────────────┐
│ LLM Layer  │ │ Conversation │ │ Runtime Context (per environment) │
│ core/llm/  │ │ Memory       │ │ environments/<id>/index.js        │
│ Claude     │ │ core/memory  │ │  persona, business rules, required│
│ adapter    │ │ (SQLite,     │ │  info, sample prompts             │
│ (+scripted │ │ append-only) │ │ Tool Registry: tools.js           │
│ for tests) │ └──────────────┘ │  name, description, JSON schema   │
└────────────┘                  └───────────────┬───────────────────┘
                                ┌───────────────▼───────────────────┐
                                │ Backend Layer  environments/<id>/ │
                                │ service.js — rules, validation,   │
                                │ transactions, idempotency; also   │
                                │ served as REST via routes.js      │
                                └───────────────┬───────────────────┘
                                         SQLite (node:sqlite)
```

| Layer | Location | Notes |
|---|---|---|
| LLM | `src/core/llm/` | `AnthropicLLM` implements `complete({system, messages, tools})`. Tools and the business prompt are prompt-cached, and the current date/time comes after the cache breakpoint. `ScriptedLLM` is a deterministic stand-in for tests. |
| Orchestration | `src/core/agent.js`, `src/core/prompt.js`, `src/core/scope.js` | Identical for every business. A conversation's **scope** is either `auto` (every business) or one pinned business. In `auto`, the system prompt describes every business and how to detect intent and ask for clarification, and the model gets every business's tools. Both stay fixed for the whole session, so nothing is swapped mid-conversation and prompt caching keeps working. Each tool call is attributed to the business that owns the tool, which sets the "active business". |
| Runtime context | `src/environments/<id>/index.js` | Business name, assistant persona, instructions, required information, tools. Environments are **auto-discovered**. |
| Tool registry | `src/core/toolRegistry.js` + `environments/<id>/tools.js` | Thin adapters over the backend, each with a description and JSON input schema. |
| Memory | `src/core/memory.js` | Full transcript per session (text, tool calls, tool results) plus state (turn counter, pending confirmation). It survives restarts. |
| Backend | `src/environments/<id>/service.js`, `routes.js` | All business rules. The REST API and the agent tools call the same functions. |

### How the agent behaves

- **Understands intent and picks the business itself.** It reads the user's words and decides:
  - Symptoms, doctors or check-ups go to the clinic.
  - Flowers, gifts or deliveries go to the florist.
  - An ambiguous request ("something for tomorrow", "something for my daughter") or an unrelated one ("what's the weather?") gets a clarifying question, and no tools are called until the intent is clear.

  Details from the unclear message ("tomorrow") are kept once the user clarifies. Inside a business it maps "skin doctor" to Dermatology and "tomorrow" to an ISO date, then picks tools.
- **Acts as that business.** It speaks as that business's persona (Ava at the clinic, Fern at the florist) and follows that business's rules and required information. It uses only that business's tools for the request.
- **Switches and combines.** "Actually, first send flowers to my mom" moves to the florist mid-conversation, and each business's details stay separate. If one message asks for both ("book a dermatologist and send roses to my wife"), the agent handles one, then offers the other.
- **Dynamic tool selection.** The model chooses tools, order and parameters, and can call several in parallel. The florist test, for example, has `checkInventory` and `getFlowerPrice` running together.
- **Context and follow-ups.** The whole transcript is replayed every turn. The prompt tells the model to ask only for missing details, all at once, and never re-ask.
- **Grounded facts only.** Prices, totals, availability and references come only from tools. `placeOrder` recomputes the total server-side and ignores any price the model might supply.
- **Validation in two places.**
  1. The tool registry validates inputs against the JSON schemas.
  2. The backend validates business rules: dates in range, slot still free, valid phone, date of birth, address, stock, same-day cutoff.

  Errors go back to the model as `is_error` tool results so it can explain them and recover.
- **Alternatives.** Unavailable resources return structured alternatives that the model offers: the next free dates, other doctors, flowers of the same colour or type with enough stock.
- **Confirmation enforced in code, not just in the prompt.** Tools marked `requiresConfirmation` (`bookAppointment`, `placeOrder`) work in two steps:
  1. The first call runs a full dry-run validation and returns `awaiting_confirmation` with a summary. Nothing is saved.
  2. The operation runs only when the identical operation is requested again **in a later user turn**. Calling it twice in the same turn does not work. What gets committed is exactly what was shown to the user.
- **No duplicates.**
  - Each confirmed operation carries an idempotency key, recorded in the `operations` table, so a replayed call returns the original result.
  - Slot claims are atomic: `UPDATE … WHERE status='available'` plus a `UNIQUE(slot_id)` constraint.
  - A patient can't be booked at the same time with two doctors.
  - Identical florist orders within 30 minutes are rejected.
  - Stock is decremented atomically inside a transaction.
- **Pinned mode.** A session can also be pinned to a single business. It then sees only that business's prompt and tools. The `UNKNOWN_TOOL` guard rejects tools from other businesses.
- **Graceful failure.** LLM/API errors, refusals, truncation, tool crashes and runaway loops (12-step limit) all produce a friendly reply. Internal error details are never shown to the user.

### Adding a new business environment

Create `src/environments/<id>/index.js` that exports a runtime context, and the loader picks it up. The single assistant then serves the new business too: its description, persona, rules and tools are added to the agent's prompt, and the agent routes to it by intent. No changes to `src/core` are needed. Tool names must be unique across businesses; loading fails with a clear error otherwise. A test (`agent.core.test.js › extensibility`) runs a made-up "salon" environment on the unchanged agent.

```js
export default {
  id: 'salon', name: 'Salon', businessName: 'Shear Joy Salon', assistantName: 'Sam',
  capability: 'booking haircuts at Shear Joy Salon',   // how the assistant describes this business
  description: '…', greeting: '…', instructions: '…business rules…',
  groundedFacts: 'stylists, times and prices', alternativeNoun: 'stylists or times', transactionNoun: 'booking',
  requiredInformation: [{ action: 'booking', fields: ['service', 'time', 'name', 'phone'] }],
  samplePrompts: ['…'],
  tools: [/* { name, description, inputSchema, execute(args, ctx), requiresConfirmation?, preview? } */],
  setupSchema(db) {/* CREATE TABLE … */}, seed(db, clock) {/* demo data */},
  routes({ db, clock, wrap }) {/* optional Express router */},
  localPlanner(ctx) {/* optional: enables local mode → { toolCalls: [...] } or { text } */},
  localIntent(text) {/* optional (local mode): { score, index } — how strongly a message is about this business */},
};
```

With Claude, a new environment needs only its runtime context and tools; Claude handles the intent detection. Local mode additionally needs a `localPlanner` and a `localIntent`. Without one, local mode replies that an API key is required for that environment.

---

## Tools

**Clinic:**

| Tool | Purpose |
|---|---|
| `searchDoctors` | By speciality (synonyms such as "skin" or "kids" work), name, and optionally a date; returns free-slot counts. |
| `getDoctorAvailability` | Which days a doctor has free slots in a date range. |
| `getAvailableSlots` | Bookable slot IDs for a date, by doctor or speciality. When nothing is free, it returns alternatives. |
| `bookAppointment` ⚠ | Requires slot, patient name, phone and date of birth; email and reason are optional. Needs confirmation. |

**Florist:**

| Tool | Purpose |
|---|---|
| `searchFlowers` | Free text, colour, category or occasion. |
| `checkInventory` | Live stock for a quantity, with alternatives when short. |
| `getFlowerPrice` | Unit price, plus bulk discounts: 5% for 12 or more, 10% for 24 or more. |
| `calculateOrderTotal` | Discounts, delivery fee and 8% tax. Standard delivery is $7.99 (free over $100); same-day is $14.99 if ordered before 14:00. |
| `placeOrder` ⚠ | Items, date, recipient, address, sender name and phone; card message optional. Needs confirmation. |

⚠ = state-changing; goes through the confirmation gate.

## REST API

| Method & path | Description |
|---|---|
| `GET /api/environments` | Scopes: `auto` (all businesses) and one per business, with tools and sample prompts. |
| `POST /api/sessions` `{environment?}` | Start a conversation. The default is `auto`; pass a business id to pin it. |
| `POST /api/chat` `{sessionId?, environment?, message}` | Send a message. Returns `{reply, status, trace, activeEnvironment, pendingConfirmation}`. Each trace entry names its `environment`. |
| `GET /api/sessions/:id` | Transcript, including tool calls. |
| `GET /api/clinic/doctors?speciality=&name=&date=` · `GET /api/clinic/doctors/:id/availability?from=&days=` · `GET /api/clinic/slots?date=&doctorId=&speciality=` | Clinic lookups. |
| `POST /api/clinic/appointments` (optional `Idempotency-Key` header) · `GET /api/clinic/appointments[/:reference]` | Clinic bookings. |
| `GET /api/florist/flowers?q=&color=&category=&occasion=` · `GET /api/florist/flowers/:id/inventory?quantity=` · `GET /api/florist/flowers/:id/price?quantity=` | Florist lookups. |
| `POST /api/florist/quotes` · `POST /api/florist/orders` · `GET /api/florist/orders[/:reference]` | Florist quotes and orders. |

Business errors return `{error: {code, message, details}}`: 400 for validation, 404 for not found, 409 for conflicts such as a taken slot, a duplicate or insufficient stock.

## Sample data

Seeded automatically and relative to today, so the demo always has availability.

- **7 doctors:** Dermatology ×2, Cardiology, Pediatrics, General Practice, Orthopedics, ENT. Working days differ per doctor and the clinic is closed on Sundays. Slots run 21 days ahead, and about a third are pre-booked to look realistic.
- **13 flowers.** Deliberate edge cases:
  - *White Lily* and *Pink Peony* are out of stock.
  - *Pink Rose* has only 8 stems.
  - *Purple Orchid* is sold by the pot.

`npm run seed` resets everything: data, conversations and stock.

## Test scenarios

### Automated (`npm test`, no API key needed)

These drive the real orchestrator, tools, backend and SQLite with a scripted LLM standing in for the model.

| Area | Covered |
|---|---|
| Successful operations | Dermatologist tomorrow → slots → details → confirm → booked. 12 red roses tomorrow → search → parallel inventory and price → details → total → confirm → order placed, stock decremented. |
| Missing information | A missing required field becomes `INVALID_INPUT` and the model asks the user. Conversation memory is carried across turns and across a restart. |
| Unavailable resources | Sunday at the clinic → next available dates. White lilies out of stock → alternatives. Slot taken between preview and confirm → `SLOT_UNAVAILABLE`, nothing booked. |
| Invalid requests | Past or too-far dates, invalid phone, date of birth or address, quantity over the limit, unknown doctor or flower, tool from another environment (`UNKNOWN_TOOL`), empty message, unknown session. |
| Safety and integrity | Confirmation can't be skipped within one turn. Changed details need a fresh confirmation. Idempotent replays. Double-booking and duplicate-order prevention. Same-day cutoff. |
| Robustness | LLM outage, refusal, truncated tool call, crashing tool (no internal details leaked), runaway loop limit, concurrent messages in one session serialised. |
| Intent and routing | One prompt and tool set covering every business, unchanged across turns. Active business follows the tools used. Pinned sessions only see their own business. Local mode: detection from the request, clarifying question for unclear, weak or unrelated requests, earlier details kept after clarification, switching mid-conversation without details leaking between businesses, one message for two businesses (first handled, then the second offered), friendly close. |
| Extensibility | A new "salon" environment runs on the unchanged core. |
| Local mode | Date, time, date-of-birth, phone and name extraction. Multi-turn clinic booking with details spread over messages. Decline, then change the time. Doctor-by-name availability. Florist order in one message. Ambiguous flower → priced options. Partial stock. Out-of-scope requests. Provider auto-selection. |

### End-to-end (`npm run scenarios`, Claude or local mode)

Ten scripted user conversations, all run against the single auto-detecting agent. All ten pass in local mode. Each is checked against the database, not the model's wording:

| Scenario | Checks |
|---|---|
| `clinic-success` | Exactly one appointment, booked only after confirmation. |
| `clinic-missing-info` | Agent asks a follow-up and books nothing. |
| `clinic-unavailable` | Dermatologist on Sunday → an alternative date is suggested. |
| `clinic-invalid-request` | Neurosurgeon → the specialities actually offered are listed. |
| `florist-success` | One order, total matches the backend quote, stock decremented by 12. |
| `florist-unavailable` | White lilies → alternatives offered. |
| `unsupported-service` | Dentist → the agent says dentistry isn't offered, lists what is, and books nothing. |
| `intent-ambiguous` | "I need something for tomorrow" → asks clinic or florist; no tools called. |
| `intent-unrelated` | Weather question → explains what it can help with; no tools called. |
| `intent-switch-business` | Books a dermatologist, then orders roses in the same conversation; both persisted. |

### Manual prompts to try in the UI

- *Intent:* "I need something for tomorrow" → clarifying question · "I have a bad rash" → clinic · "Book a dermatologist tomorrow and send 12 red roses to my wife" → both, one after the other · after a booking, "Also send sunflowers to her on Friday" → switches to the florist.

- *Clinic:* "Book me an appointment with a dermatologist tomorrow" · "When is Dr. Gomez next available?" · "I need a skin doctor on Sunday" · "Book a neurosurgeon".
- *Florist:* "I want to send 12 red roses tomorrow" · "Do you have white lilies?" · "12 pink roses for Friday" (only 8 in stock) · "How much would 30 tulips cost?"

## Project structure

```
src/
  server.js, app.js            entry point and composition root (dependency-injected)
  core/                        environment-agnostic intelligence and orchestration
    agent.js                   orchestration loop, confirmation gate, error handling
    prompt.js                  system prompt built from the businesses in scope (intent and clarification rules)
    scope.js                   conversation scopes: "auto" (all businesses) or one pinned business
    toolRegistry.js, schema.js tool registry and JSON-schema validation
    memory.js                  conversation memory (SQLite)
    clock.js, errors.js
    llm/anthropic.js           Claude adapter (Anthropic SDK)
    llm/local.js               local mode: intent router plus each business's rule-based planner (no API key)
    llm/scripted.js            deterministic LLM for tests
    nlu.js                     text extractors used by local mode (dates, times, names, phones)
  environments/
    index.js                   auto-discovery and seeding of environments
    clinic/  florist/          index.js (runtime context) · tools.js · service.js (backend) · routes.js (REST) · seed.js · local.js (local-mode intent and planner)
  db/                          SQLite connection, core tables, idempotency ledger
  public/                      chat UI (plain HTML/CSS/JS)
scripts/                       seed, CLI chat, live scenarios
tests/                         node:test suites
```
