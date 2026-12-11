# Architecture — Multi-Service AI Agent Platform

Two independent conversational agents — a **Clinic receptionist** and a **Florist shop assistant** — share one
AI orchestration layer but own their own prompts, tools, entities, services and conversation history.

```
┌──────────────────────────── React (Vite, TS, Tailwind) ────────────────────────────┐
│ Login/Register · Dashboard · Agent picker · Clinic chat · Florist chat              │
│ Doctors · Appointments · Products · Orders · History · Profile · Settings           │
│ Chat renders "UI blocks" returned by tools: doctor cards, slot pickers,             │
│ product cards, order/appointment confirmation cards                                 │
└──────────────┬──────────────────────────────────────────────────────────────────────┘
               │ Axios, JWT bearer token, /api/**
┌──────────────▼──────────────────── Spring Boot 3 (Java 21) ─────────────────────────┐
│ security/   JWT filter, BCrypt, role-based access (ADMIN, STAFF, CUSTOMER)          │
│ controller/ auth, users, conversations, agent chat                                  │
│ clinic/     entities · repos · services · REST controllers · ClinicAgent + tools    │
│ florist/    entities · repos · services · REST controllers · FloristAgent + tools   │
│ ai/                                                                                 │
│   agent/    AgentDefinition (SPI), AgentRegistry, AgentOrchestrator (tool loop)     │
│   tools/    AgentTool (SPI), ToolContext, ToolResult, JSON-schema helpers           │
│   prompts/  PromptLoader (system prompts in resources/prompts/*.md)                 │
│   llm/      LlmClient interface + OpenAiChatClient (Chat Completions + tools)       │
└──────────────┬───────────────────────────────────────────┬──────────────────────────┘
               │ JPA / Hibernate, Flyway migrations         │ HTTPS (server side only)
        ┌──────▼──────┐                              ┌──────▼──────┐
        │ PostgreSQL  │                              │ OpenAI API  │
        └─────────────┘                              └─────────────┘
```

## Key design decisions

| Concern | Decision |
|---|---|
| Agent isolation | Each agent is a Spring bean implementing `AgentDefinition` (type, system prompt, tool list). A conversation is bound to exactly one agent type; the orchestrator refuses to continue a conversation through a different agent. Tools of one agent are never exposed to the other. |
| AI integration | A thin `LlmClient` abstraction over OpenAI Chat Completions with native tool calling. The orchestrator runs the loop: send history + tool schemas → execute requested tools → feed results back → repeat (bounded) until a final answer. Swappable and mockable in tests. |
| Truthfulness | The model only learns facts from tool results. Booking/order tools return `success:false` with an error message on failure, and the system prompts forbid claiming success without a successful tool result. Confirmation cards in the UI are rendered **from tool results, not from model text**, so the UI never shows a fake confirmation. |
| Rich chat UI | Tools can attach typed `UiBlock`s (`doctor_list`, `slot_picker`, `appointment_confirmation`, `product_list`, `order_summary`, `order_confirmation`, …). They are stored with the assistant message and rendered as cards; clicking a card sends a natural-language message back to the agent. |
| Context / memory | Full history persisted in `messages` (including tool calls/results). Each turn loads the most recent window (configurable), trimmed so it never starts with an orphan tool message. |
| Double booking | Partial unique index `(doctor_id, appointment_date, start_time) WHERE status <> 'CANCELLED'` + service-level check; constraint violations are translated to a clean "slot no longer available" error. |
| Inventory | `flower_inventory` row per product with optimistic locking (`@Version`); orders decrement stock in one transaction, cancellations restock. |
| Schema | Flyway SQL migrations (`ddl-auto=validate`) — explicit keys, indexes, unique constraints and timestamps. |
| AuthZ | CUSTOMER sees only their own appointments/orders/conversations (checked in services and in tools via `ToolContext`). STAFF/ADMIN manage doctors, products, all appointments and orders. ADMIN manages users. |
| Secrets | `OPENAI_API_KEY`, `JWT_SECRET`, DB credentials only via env vars; never sent to the frontend. Without a key the agent endpoint returns a clear "AI not configured" error — no fake replies. |

## Domain rules

**Clinic**
- Availability = weekly rows per doctor (`day_of_week`, `start_time`, `end_time`, `slot_minutes`).
- Free slots = generated slots − active appointments − past times. Bookable window: today … +60 days.
- Appointment code `APT-XXXXXXXX`; statuses `BOOKED`, `RESCHEDULED` → shown as booked, `CANCELLED`, `COMPLETED`.
- Agent never diagnoses or prescribes; emergencies → emergency services.

**Florist**
- Delivery: earliest tomorrow, latest +30 days; slots `MORNING` (9–12), `AFTERNOON` (12–16), `EVENING` (16–20).
- Delivery charge: flat fee (default 7.99) waived when subtotal ≥ free threshold (default 75.00) — configurable.
- Order code `FLW-XXXXXXXX`; statuses `PENDING → CONFIRMED → OUT_FOR_DELIVERY → DELIVERED`, or `CANCELLED`.
- Cancellation allowed only while `PENDING`/`CONFIRMED` **and** at least 24h before the delivery date starts.

## Data model (PostgreSQL)

Common: `roles`, `users`, `user_roles`, `conversations`, `messages`
Clinic: `patients`, `doctors`, `doctor_availability`, `appointments`
Florist: `flower_categories`, `flower_products`, `flower_inventory`, `customers`, `delivery_addresses`,
`flower_orders`, `flower_order_items`

## Phases

1. Architecture & project setup — Maven wrapper project, Vite app, compose Postgres, env examples.
2. Database design & core backend — Flyway schema, common entities, security/JWT, auth, error handling.
3. Clinic — doctors, availability, slot engine, appointments API + tests.
4. Florist — catalog, inventory, pricing, orders API + tests.
5. AI — LLM client, orchestrator, tool framework, both agents + tools, conversations API + tests.
6. Frontend chat — chat UI with cards, typing indicator, suggestions.
7. Frontend management — dashboard, doctors, appointments, products, orders, history, profile, settings.
8. Testing & bug fixing — full test run, end-to-end smoke test against a running stack.
9. Docker & docs — Dockerfiles, compose stack, README.
