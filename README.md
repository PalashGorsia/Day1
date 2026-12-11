# Booking Agent — one core, two verticals

A conversational booking engine where the vertical is configuration, not code.
Two agents — a flower shop and a clinic — run off the same state machine.

```bash
npm start      # the console at http://localhost:4173
npm run demo   # the same engine, scripted, in the terminal
```

No install, no API key, no network. Node 26 runs the TypeScript directly.

## The console

A three-pane web UI over the real engine — the server in `src/server.ts` holds live
`BookingAgent` instances and the mocks; the browser only renders.

**Agent switcher** (top) swaps vertical, accent and backend. Each switch starts a fresh
session against that vertical's mock.

**Agent settings** (left) edit the live config:

- *Identity* — display name, persona, tone.
- *Guardrails* — add or remove house rules; they compile straight into the system prompt.
  The machine still enforces flow and validation regardless, so a guardrail shapes what the
  agent **says**, never whether it can skip a required field or call a gated tool.
- *Reservation* — hold TTL, and `holdOnPresent`. Turn it on for Flourist and the panel warns
  you: Shopify has no reservation primitive, so the agent would be promising availability it
  cannot secure.
- *Language layer* — Scripted or Claude (see below).
- *System prompt* — rendered live from everything above. **Edit template** opens the shared
  template itself, so you can change the prompt for a session without touching disk.

Changes are session-scoped. *Apply & restart* rebuilds the agent; *Revert* reloads from disk.

**Inspector** (right):

- *State* — the machine's current state, which tools are reachable (`confirm` is struck
  through until a hold exists), the active hold marked *synthesized* or *native*, and the
  slot checklist.
- *Trace* — every backend call as the adapter makes it, grouped by turn.
- *Backend* — what an eval suite would assert on.
- *Inject failure* — "Someone takes my slot" arms a competing customer against your held
  window; "Expire my hold" lapses the reservation. Both produce real recoveries, not canned
  copy.

To read the run as a page instead of in the terminal:

```bash
npm run html     # writes demo.html — transcripts, tool traces and invariants
```

## What the demo shows

1. **One core, two verticals** — line counts for the shared engine vs. each vertical config.
2. **The two prompts**, both rendered from `src/prompts/template.md` + config. This is the
   literal answer to "same base, different prompts" — the prompt is an output of the
   config, not a hand-written file that can drift from the machine.
3. **Run A — Flourist**, against a Shopify-shaped backend with **no native hold**.
   Mid-conversation, a competing customer takes the last courier slot. The agent's
   synthesized hold fails at checkout, and it recovers along a scripted path rather
   than improvising.
4. **Run B — Clinic**, against a Cal.com-shaped backend **with** native reservations.
   Every presented slot is held before it's named, the unchosen ones are released,
   and a reschedule goes through `modify()` rather than a second `confirm()`.
5. **Final backend state** — what an eval suite asserts on, instead of agent wording.
6. **Invariants** — six checks including tool gating and idempotency replay.
7. **The LLM seam.**

## The language layer

Two implementations of one interface, chosen per session:

| | Scripted | Claude |
|---|---|---|
| `extract` | regex per slot + whole-utterance fallback | structured output against a schema built from the outstanding slots |
| `chooseOption` | numeric and label matching | structured output, validated against the ids actually on offer |
| `render` | config copy templates | rewrites the deterministic line in the agent's voice |
| Cost | none | per call |

Claude uses `claude-opus-5-5` at `effort: "low"` (override with `BOOKING_AGENT_MODEL`).
Credentials: `ant auth login`, or `ANTHROPIC_API_KEY`. Without them the console says so
and the session silently runs scripted.

What the model still cannot do, in either mode:

- decide what to ask next — `requirements.ts`
- decide whether an answer is acceptable — `validators.ts`
- call a tool — `agent.availableTools()`, gated by state

The extraction schema is rebuilt every turn from exactly the slots the requirements engine
says are outstanding, so the model cannot fill a slot that isn't being asked for or invent
one that isn't in the config. Option lists, booking references and held-slot notices are
never model-generated — those render from config copy even in Claude mode, so a wrong
reference number or an invented delivery window is not reachable.

Every call falls back to the scripted implementation on any failure rather than throwing;
the reason surfaces on the `nlu:` badge. A rate-limited model degrades the wording, not
the booking.

**The gate for trusting this:** the invariants must hold identically in both modes. That is
Phase 4's eval suite, which does not exist yet — until it does, the Claude path is wired
but unproven.

## Architecture

```
src/core/      contract.ts      the five verbs
               agent.ts         the shared state machine — transitions are code
               requirements.ts  "what's still missing?" — never asked of the model
               validators.ts    named validators referenced by config
               prompt.ts        one template, rendered per vertical
src/nlu/       types.ts         THE LLM SEAM
               scripted.ts      deterministic default — what the eval suite runs on
               claude.ts        drop-in stub, with the tool schema it would use
src/adapters/  shopify.ts       synthesizes a hold; compensates on 422
               calcom.ts        native reservation, maps straight through
src/mocks/     *.mock.ts        shaped from the real APIs' docs, not from our contract
src/verticals/ *.json           the entire difference between the two agents
```

### The division of labour

| Decision | Owner |
|---|---|
| What to ask next | `requirements.ts` (code) |
| Whether an answer is valid | `validators.ts` (code) |
| Which tool may be called | `agent.availableTools()` (code, gated by state) |
| What the user meant | NLU (model, when enabled) |
| What words to say | NLU (model, when enabled) |

The model is a subroutine. It cannot advance state, cannot call a tool, and cannot
decide an answer is good enough.

### The asymmetry worth noticing

Shopify has no reservation primitive. Cal.com does. That single difference propagates
all the way up to what each agent is allowed to *say*:

- `holdOnPresent: true` (clinic) — every option is reserved before it's named.
- `holdOnPresent: false` (flourist) — options are shown unheld, the copy says so
  explicitly, and the contention failure path is a first-class flow.

An abstraction that hid this difference would be lying to the user on one of the
two verticals.

## Adding a vertical

1. A `src/verticals/<id>.json`.
2. An adapter implementing `BookingBackend` (five verbs + `releaseHold`).
3. A mock shaped from that backend's real API docs.

No changes to `core/`. If a new vertical needs one, the abstraction was wrong —
that's the signal to look at, and `modify` is where it will show up first.

See [PLAN.md](PLAN.md) for the phased build-out, including the adversarial eval
harness and the restaurant-table test that would prove the contract is general
rather than merely appointment-shaped.
