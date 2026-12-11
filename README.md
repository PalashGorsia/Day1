# Bloom & Bough: occasion-aware florist booking agent

A terminal chat agent that takes flower orders the way a thoughtful florist would. A wedding, a funeral, a hospital
get-well and an office standing order each get different questions, recommendations, tone, lead times, payment
terms and safety checks.

Built with the **OpenAI Agents SDK for TypeScript** (`@openai/agents`), SQLite and zod.

## Quick start

```bash
npm install
# create a .env file in the project root (it is git-ignored), see "Configuration" below
npm run dev                 # chat in the terminal
npm test                    # 48 offline tests, no API key needed
```

### Configuration (`.env`)

```bash
MODEL_PROVIDER=openai          # openai | aisdk
OPENAI_API_KEY=                # your key; never commit it
MODEL=gpt-4o-mini              # empty = SDK default
GUARDRAIL_MODEL=gpt-4o-mini    # cheaper model for the guardrail classifiers
FLORIST_DB=./data/florist.db   # created and seeded on first run
FLORIST_NOW=                   # pin the shop clock, e.g. 2026-12-11T09:00 (empty = real time)
TONE_GUARDRAIL=on              # off = skip the LLM tone reviewer
```

Useful CLI commands: `/whoami 555-0101` (Priya, who has a cat), `/whoami 555-0102` (Daniel, pollen allergy),
`/debug` (shows tool calls, handoffs, guardrails and approvals), `/reset`, `/quit`.
Set `FLORIST_NOW=2026-12-11T09:00` in `.env` to pin the shop clock for demos.

## Design: the LLM converses, the code decides

| Layer | Responsibility |
|---|---|
| `src/domain/` | Pure, unit-tested business rules: occasion policies (`occasions.ts`), `validateOrder()` (`policy.ts`), `quote()` (`pricing.ts`), cancellation terms. |
| `src/services/orders.ts` | The only code that books, changes or cancels. It re-runs `validateOrder()` every time, so a confused or prompt-injected model still cannot book a disallowed order. |
| `src/tools/` | Thin `tool()` wrappers the agents call. |
| `src/agents/` | Concierge (triage) plus four specialists with their own persona and rules. |
| `src/guardrails/` | Input relevance/abuse/injection screen; output tone check per occasion. |
| `src/chat.ts` | Turn engine: history, approval loop, tone retry. UI-agnostic. |
| `src/index.ts` | Terminal UI. |

```
User ─▶ Concierge ──handoff(OccasionBrief)──▶ Wedding Planner | Sympathy and Funeral | Celebrations | Corporate and Events
          ▲                                                    │
          └──────────── handoff back if the occasion changes ◀─┘
Specialists ─▶ search_catalog · find_delivery_location · check_availability · get_quote · validate_order
               get_customer_profile · register_customer · update_safety_profile · escalate_to_human
               create_booking* · modify_booking* · get_cancellation_terms · cancel_booking*    (* customer approval)
```

### What makes the decisions intelligent

- **Triage with a brief.** The Concierge works out the occasion. If it is ambiguous ("white lilies for Saturday"), it asks
  one question, because the right answer differs completely between a wedding and a funeral. The handoff carries an
  `OccasionBrief`, so the specialist never asks again.
- **Occasion policies** (`occasions.ts`): lead time (wedding 21 days, corporate 48h, funeral 3h), same-day cutoffs,
  deposit (wedding 30%, corporate invoiced, others paid in full), upselling allowed or not, forbidden and discouraged items,
  card-message red flags, and capacity (2 weddings per day).
- **Rules with three severities** (`policy.ts`):
  - `block` means the order cannot be booked. The rule returns concrete alternatives.
  - `warn` means the agent must raise it, and the customer must confirm. `create_booking` refuses until the warning code is acknowledged.
  - `info` means it is worth mentioning.

  Covered: past dates, lead time, funeral pieces at least 2h before the service, location hours, hospital ward bans,
  no latex at hospitals, strong scent, pet toxicity (lilies and cats), pollen allergy, seasonality with substitutes,
  wedding capacity, delivery-window capacity (funerals are always squeezed in), celebratory items or card text at a
  funeral, "wrong message" flowers for romance, and family-only casket sprays.
- **Approval only when the action would actually go through.** `needsApproval` re-runs the rules. A blocked order is
  refused with reasons instead of asking the customer to confirm something impossible. The customer sees the exact
  summary and quote computed by code.
- **Prices only from code.** Agents must quote `get_quote`. There are no rush fees for funeral or sympathy orders.
- **Tone guardrail.** Sympathy replies with `!`, emojis or celebratory words are caught by a deterministic check, and
  replies that don't fit the occasion are caught by an LLM reviewer. The reply is rewritten once before the customer
  sees it, keeping all tool results, so a booking is never lost or duplicated.
- **Privacy.** Bookings are only visible to the identified customer who owns them.

## Model provider

`MODEL_PROVIDER=openai` (default) uses the native SDK path. Traces appear in the OpenAI dashboard.
Leave `MODEL` empty for the SDK default, and set `GUARDRAIL_MODEL` to a cheaper model for the classifiers.

To use another provider (for example Anthropic or Google) through the Vercel AI SDK adapter:

```bash
npm install @openai/agents-extensions @ai-sdk/anthropic
# .env
MODEL_PROVIDER=aisdk
AISDK_PROVIDER=anthropic
MODEL=claude-sonnet-5-5
ANTHROPIC_API_KEY=...
```

## Tests

- `npm test` runs 48 tests offline:
  - every policy rule
  - pricing math
  - the booking service against an in-memory SQLite database
  - **end-to-end agent flows** using the SDK's `ScriptedModel`: handoff with brief, approve or decline, a policy-breaking order refused without asking, the tone-guardrail rewrite, and wedding cancellation terms
- `RUN_LLM_TESTS=1 npm test` also runs live-model scenarios: funeral, wedding, rush wedding, ambiguous lilies, ICU, cat plus lilies, off-topic. This costs API credits.
- `npm run typecheck`
- `npm run seed` resets `data/florist.db` to the demo catalog.

## Seed data

- 40 flowers with seasonality, pet toxicity, scent and pollen
- 37 catalog items tagged by occasion
- 7 delivery locations: two funeral homes, a church, a hospital with ward rules, two wedding venues and an office
- 3 customers
- 19 June 2027, already at wedding capacity
