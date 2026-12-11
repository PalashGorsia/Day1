# Booking Agent — Build Plan

A reusable conversational booking engine, proven by two verticals:
**Flourist** (flower order + delivery slot) and **Clinic** (appointment).

**Success criterion:** vertical #3 takes a weekend.

> **Status:** a working vertical slice of Phases 0–3 is already in the repo —
> both verticals run off one core, with two mocks and two adapters.
> `npm run demo`. Phase 4 (adversarial harness + shared scenarios) and
> Phase 5 (live Claude NLU) are the remaining work; see README.md.

## Guiding decisions

1. **Deterministic core, LLM at the edges.** The state machine, slot validation and
   tool gating are plain code. The LLM only maps utterance → slot values and renders
   copy. This is what lets the whole thing run and be tested with zero API calls.
2. **Build both verticals ugly first, extract second.** Phases 1 and 2 are allowed —
   expected — to duplicate each other. The abstraction gets extracted in Phase 3 from
   two real implementations, not designed up front against an imagined average.
3. **Mocks are written from real API docs, not from our contract.** `MockShopify`
   mimics Shopify's cart/checkout shapes; `MockCalcom` mimics Cal.com's slots/bookings.
   We never make a network call, but the adapter layer does real translation work.
4. **No slot is ever announced without being held.** Runtime invariant, not a prompt
   instruction.

**Stack assumption:** TypeScript + Node, `vitest` for tests, zod for schemas.
Say the word if you'd rather have Python.

---

## Target layout

```
src/
  core/
    contract.ts        # the five verbs, as types
    machine.ts         # deterministic conversation state machine
    requirements.ts    # "what slot do I still need?" engine
    holds.ts           # hold lifecycle, TTL, idempotency keys
    errors.ts          # SlotTaken, HoldExpired, ConfirmAmbiguous...
  nlu/
    types.ts           # NLU interface — the LLM seam
    scripted.ts        # default: deterministic, no LLM
    claude.ts          # Phase 5
  adapters/
    shopify.ts         # no native hold -> synthesizes one
    calcom.ts          # native hold
  mocks/
    shopify.mock.ts    # shaped like Shopify's API
    calcom.mock.ts     # shaped like Cal.com's API
    chaos.ts           # latency, 429s, slot-stealing, duplicate writes
  verticals/
    flourist/config.yaml
    clinic/config.yaml
  prompts/
    template.md        # one template, rendered from config
eval/
  runner.ts            # scripted conversations -> assert final backend state
  scenarios/           # shared across every vertical
```

---

## The contract

```ts
interface BookingBackend {
  searchAvailability(c: Constraints): Promise<Option[]>
  hold(option: Option, ttlSeconds: number): Promise<Hold>
  confirm(holdId: string, payload: ConfirmPayload, idempotencyKey: string): Promise<Booking>
  modify(bookingId: string, changes: Changes): Promise<Booking>
  cancel(bookingId: string, reason?: string): Promise<void>
}
```

`modify` is the verb expected to leak. Verticals get a policy hook
(`canModify(booking, changes) -> Allowed | Denied(reason)`) rather than us pretending
one implementation covers both a 24-hour clinic rule and a flower address edit.

---

## Phases

### Phase 0 — Scaffold
- `npm init`, TypeScript, vitest, zod, yaml.
- `src/core/contract.ts` with the five verbs and shared types.
- One passing smoke test.

**Done when:** `npm test` runs green on an empty suite.

### Phase 1 — Flourist, end-to-end, hardcoded
- `MockShopify` built from Shopify cart/checkout doc shapes: line items, a cart that
  does **not** reserve inventory, checkout that can fail with `inventory_unavailable`.
- `ShopifyAdapter` synthesizes `hold`: local optimistic reservation + compensating
  release on failed confirm. This is the most interesting code in the project.
- Hardcoded slot list: recipient address, delivery date, bouquet, card message, payment token.
- Scripted NLU (regex/choice-based). No LLM.
- Happy path works from first message to a booking id.

**Done when:** a scripted conversation produces a confirmed order in the mock, and
a slot stolen between `hold` and `confirm` produces a clean recovery, not a crash.

### Phase 2 — Clinic, end-to-end, hardcoded
- `MockCalcom` from Cal.com's docs: slot listing, native reservation with TTL, booking
  with idempotency, reschedule and cancel endpoints.
- Deliberately **copy-paste** Phase 1's machine and edit it. Do not abstract yet.
- Slots: patient identity, visit type (which drives duration), provider preference,
  date window.
- Reschedule is a first-class flow here, not an afterthought.

**Done when:** book, reschedule and cancel all work, and the duplication between
the two verticals is visible and annoying.

### Phase 3 — Extract the abstraction
- Diff the two machines. Everything identical → `core/`. Everything different →
  config or policy hook.
- Write `requirements.ts`: given config + collected slots, return the next missing
  requirement and its validator.
- Write the config schema and port both verticals onto it.
- Render the system prompt from config via `prompts/template.md`.
- Tool gating: `confirm` is absent from the available tool list until a valid hold exists.

**Done when:** both verticals run off `core/` + a YAML file, and the two YAML files
are the only vertical-specific artifacts besides adapters.

### Phase 4 — Adversarial mocks + eval harness
- `chaos.ts` flags, injectable per scenario:
  - slot taken between search→hold, and between hold→confirm
  - `confirm` times out but actually succeeded (tests idempotency key)
  - 429 / rate limit
  - 2–5s latency
  - hold expires mid-conversation
- `eval/runner.ts`: fixed user turns, seeded mock state, assertions on **final backend
  state**, not on agent wording.
- 30–50 scenarios in `eval/scenarios/`, **shared across both verticals**:
  - `user_changes_mind_mid_booking`
  - `slot_stolen_during_hold`
  - `double_confirm_is_idempotent`
  - `cancel_then_rebook`
  - `hold_expires_before_confirm`
  - `backend_down_during_search`
  - `user_supplies_everything_in_one_message`
  - `user_supplies_nothing_and_rambles`

**Done when:** the same suite passes against both verticals with only the config and
adapter swapped. This suite *is* the abstraction, expressed as behavior.

### Phase 5 — LLM layer (pluggable)
The seam is a single interface, defined in Phase 0 and implemented twice:

```ts
interface NLU {
  extract(utterance: string, expecting: Requirement[], ctx: Context): Promise<SlotUpdates>
  render(intent: RenderIntent, ctx: Context): Promise<string>
}
```

- `scripted.ts` — the default. Deterministic, free, used by the whole eval suite.
- `claude.ts` — Claude for extraction (structured output against the requirement
  schema) and for copy. Swapped in by config, never required.
- Eval suite runs in both modes. Scripted mode is the regression gate; LLM mode is
  measured for extraction accuracy, not for exact wording.

**Done when:** flipping `nlu: claude` in config changes nothing about which tests pass.

### Phase 6 — The weekend test (optional, but this is the real proof)
Add **restaurant table booking** against a third mock. Party size × table capacity ×
seating duration means `searchAvailability` must return *allocations*, not times.
If the contract absorbs it, it's general. If it can't, we learn we built an
appointment framework — worth knowing, and worth renaming.

---

## Known risks

| Risk | Where it bites | Mitigation |
|---|---|---|
| Mocks written to fit our contract prove nothing | Phase 1–2 | Build mocks from real API docs first |
| `hold` means two different things with/without native support | Phase 1 | Shopify adapter forced to synthesize it early, on purpose |
| `modify` doesn't generalize | Phase 3 | Policy hook escape hatch rather than a forced single impl |
| Abstraction extracted too early | Phase 3 | Phases 1–2 are deliberately duplicated |
| LLM silently owns state | Phase 5 | Transitions are code; tools gated by state, not by prompt |

---

## Order of work

Phases are sequential. Phase 4's harness can be started during Phase 2 — the scenario
list is useful as a design pressure well before it runs.
