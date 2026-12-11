# Interactive Appointment Booking Agent

An AI agent that books, reschedules, cancels and looks up appointments for two businesses through natural conversation:

- **Clinic** (CareWell Family Clinic): doctor consultations across four specialties.
- **Florist** (Petal & Stem Floral Studio): wedding, event, arrangement and bouquet consultations.

**Stack:** FastAPI · LangGraph · Claude (Anthropic) · React + TypeScript (Vite) · SQLite.

The agent works out what information is missing and calls tools to check real availability. It suggests alternatives when a slot is taken, recovers from API failures, and persists bookings in SQLite. It only writes data after the user explicitly confirms, and that rule is enforced in code.

---

## Quick start

Requirements: Python 3.10+ and Node 18+.

```bash
# 1. Backend
python3 -m venv .venv
.venv/bin/pip install -r backend/requirements.txt
cp .env.example .env                       # add ANTHROPIC_API_KEY (or OPENAI_API_KEY / GOOGLE_API_KEY)

cd backend
../.venv/bin/python -m database.seed --reset    # create + seed data/appointments.db
../.venv/bin/python -m uvicorn main:app --port 8000 --reload

# 2. Frontend (new terminal)
cd frontend
npm install
npm run dev                                # http://127.0.0.1:5173  (proxies /api → :8000)
```

If `python3 -m venv` fails because `ensurepip` is missing (Debian/Ubuntu), install `python3-venv`. Or run `python3 -m venv --without-pip .venv` and then `.venv/bin/python /usr/lib/python3/dist-packages/pip install --ignore-installed pip`.

### LLM provider

| `LLM_PROVIDER` | Uses |
|---|---|
| `auto` (default) | The first key found: `ANTHROPIC_API_KEY` → `OPENAI_API_KEY` → `GOOGLE_API_KEY`. With no key, it uses `mock`. |
| `anthropic` | Claude via `langchain-anthropic`. The model is set by `ANTHROPIC_MODEL` (default `claude-opus-5-5`). |
| `openai` / `gemini` | Optional alternatives with the same tools and graph. |
| `mock` | **Mock LLM**: a deterministic, rule-based stand-in that emits real tool calls through the same LangGraph graph. The whole demo runs without any API key. |

The header of the UI shows which provider is active. API keys are read only by the backend and are never sent to the frontend.

---

## Architecture

```
frontend/  React + TS single chat UI (agent infers clinic vs florist), tool-call trace, summary panel, history, DB view
backend/
  main.py            FastAPI app (lifespan: seed DB, build agent), request logging, CORS
  api/routes.py      REST: /api/health, /businesses, /sessions, /chat, /appointments
  agents/
    booking_agent.py runs a turn through the graph; builds tool trace; persists conversation history
    llm.py           provider factory (Anthropic / OpenAI / Gemini / mock) + tool binding
    prompts.py       shared agent instructions + selected-business context (date, timezone, FAQ, policies)
    mock_llm.py      MOCK LLM (no key): deterministic planner that emits tool calls
    nlu.py           rule-based parsing used only by the mock
  workflows/
    graph.py         LangGraph StateGraph: ingest → agent ⇄ tools (conditional routing, step limit)
    policies.py      confirmation guard for write actions (deterministic, independent of the LLM)
  tools/booking_tools.py  the agent's tools (validated, structured ToolResult outputs, retries)
  services/          catalog, customers, availability (mock scheduling API), bookings, sessions, time utils
  database/          schema.sql (tables, views, conflict triggers), connection, seed
  models/schemas.py  Pydantic models for tool inputs/outputs and REST payloads
  config/            env settings, JSON logging, business_profiles/{clinic,florist}.json
  tests/             end-to-end scenario tests (pytest)
  scripts/demo_scenarios.py  runs the 6 scenarios against a live server and verifies SQLite
```

### Agent loop (LangGraph)

```
START → ingest → agent ──(tool calls?)──▶ tools ──▶ agent … ──(final answer)──▶ END
                     └──(step limit)──▶ limit ──▶ END
```

- **State:** each session has a typed state, checkpointed to `data/checkpoints.db` with `thread_id = session_id`, so context survives restarts. It holds:
  - `messages`
  - `business_type`
  - `pending_action`, the summary awaiting confirmation
  - `last_booking`
  - the turn and step counters
- **ingest** starts a turn. It detects a clinic↔florist switch made in the UI and expires stale confirmations; a summary must be confirmed in the very next message.
- **agent:** the LLM sees the system prompt and the history, then decides whether to call tools or reply. The system prompt carries the business profile and the current local date and time.
- **tools** executes each tool call through the validated services layer. It applies the confirmation policy and updates structured state: the business is switched by `get_business_context`, a pending action is set by `request_user_confirmation`, and `last_booking` is set by commit tools.

### Tools

| Tool | Purpose |
|---|---|
| `get_business_context(business_type)` | Labels, hours, consultation types, required fields, policies, FAQ, local time |
| `get_services(business_type)` | Services/specialties with ids, durations, prices, providers |
| `get_doctors(specialty)` | Doctors by specialty |
| `get_florist_services(service_type)` | Florist services and the florists offering them |
| `get_availability(business_type, service_id, date, …)` | Free slots per provider. Also reports whether a preferred time is free, the nearest alternatives and other days. Retries transient failures. |
| `get_customer_details(contact_number)` | Existing customer and their bookings |
| `register_customer(customer_details)` | New customer (validated name/phone/email) |
| `request_user_confirmation(action, …)` | Validates book/reschedule/cancel and returns the summary to show the user |
| `book_appointment(booking_details)` | Creates the booking (persisted) |
| `get_booking_details(booking_id)` | Looks up a booking |
| `modify_appointment(booking_id, new_details)` | Reschedules |
| `cancel_appointment(booking_id)` | Cancels |

All tools return `{"ok": bool, "data": …, "error": {"code", "message", "retryable", "details"}}`. The LLM never touches the database directly.

### Safety and correctness

- **No booking without explicit confirmation.** `workflows/policies.py` blocks `book_appointment`, `modify_appointment` and `cancel_appointment` unless all of these hold:
  - `request_user_confirmation` succeeded for the same action in an earlier turn,
  - the user's latest message is an explicit "yes",
  - the arguments match what was confirmed.

  A blocked call goes back to the LLM as a `CONFIRMATION_REQUIRED` error.
- **Availability is never assumed.** Slots come from provider schedules minus confirmed bookings. They are re-checked when the summary is prepared and again at insert time.
- **Double bookings are prevented in the database.** A partial unique index covers `(provider, date, time)` for confirmed bookings, and `BEFORE INSERT/UPDATE` triggers reject any overlapping interval with `SLOT_CONFLICT`.
- **API failures.** The availability provider is a clearly marked `MockSchedulingAPI`. It retries with exponential backoff (`TOOL_MAX_RETRIES`). If the retries run out, the agent gets a `retryable` error and offers to try again. You can inject failures with the UI checkbox, `simulate_api_failures` in `/api/chat`, or `MOCK_API_FAILURE_RATE`.
- **Dates and times** are stored as each business's local date and time, along with its timezone (`Asia/Kolkata` by default). "Today" is resolved in that timezone, and past slots or slots less than an hour away are excluded.
- **Logging** is structured JSON (`LOG_JSON=true`), covering requests, agent steps, tool calls and blocked commits.

### Database (SQLite, `data/appointments.db`)

- `businesses`
- `services`
- `providers`: doctors and florists, also exposed as the views `doctors` and `florists`
- `provider_services`
- `customers`
- `availability`: weekly templates
- `availability_exceptions`
- `appointments`: booking id, business, service, customer, provider, date, time, start/end minute, status, timestamps
- `conversation_sessions`
- `conversation_messages`

**Seed data** (all fictional):

| Clinic doctors | Specialty |
|---|---|
| Dr. Meera Iyer | General Physician |
| Dr. Arjun Mehta, Dr. Nisha Bose | Cardiologist |
| Dr. Sana Kapoor | Dermatologist |
| Dr. Vikram Nair | Dentist |

| Florists | Services |
|---|---|
| Lila Fernandes | Wedding, event, arrangement |
| Aarav Kumar | Arrangement, bouquet, event |

| Customers | Phone |
|---|---|
| Priya Sharma | 9876543210 |
| Rahul Verma | 9123456780 |
| Ananya Gupta | 9988776655 |

Demo bookings, with dates relative to the day you seed:
- `BK-DEMO01`: dermatology, in about 3 days, 11:00
- `BK-DEMO02`: bouquet, next Saturday, 15:00
- `BK-DEMO03` and `BK-DEMO04`: cardiology tomorrow at 15:00 and 15:30, created only on weekdays

---

## Demonstration and testing

```bash
cd backend
../.venv/bin/python -m pytest tests -s          # 13 end-to-end tests with transcripts (temp DB)
../.venv/bin/python scripts/demo_scenarios.py   # the 6 scenarios against the running server + SQLite check
```

Try these in the UI:

1. **Clinic:** "Book a cardiologist tomorrow afternoon" → pick an option → "My name is Priya Sharma, 9876543210" → "Yes".
2. **Florist:** "I need a florist for my wedding — book a consultation on Saturday morning" → "2" → "Kiran Das, 9000011111" → "yes".
3. **Unavailable slot:** "Book a dermatologist on <BK-DEMO01's date> at 11am". The agent offers the nearest alternatives.
4. **Reschedule:** "Reschedule my appointment BK-…" → "Move it to next Tuesday at 2:30 pm" → "yes".
5. **Cancel:** "Cancel my booking BK-DEMO02" → "yes".
6. **Find a booking:** "Check my existing booking, my number is 9123456780" or "What's the status of BK-DEMO01?".

The same conversations also exercise these behaviours:
- changing the date midway ("Actually make it Thursday")
- an unrelated question ("Is there parking?")
- an API outage (tick the checkbox, then "try again")
- switching from clinic to florist mid-conversation

Each agent reply has a **tool calls** expander that shows the agent's decisions. The right panel shows the pending confirmation, the last booking, and the latest rows read from SQLite.

---

## Notes and limitations

- **The mock LLM** is a deterministic, rule-based planner. It exists so that the whole pipeline (graph, tools, policies, database, UI) can be shown without a key. With a real key, Claude does the language understanding and planning, guided by the system prompt and the tool descriptions.
- **Scheduling, notifications and payments** are not integrated with external systems. `MockSchedulingAPI` in `services/availability_service.py` is the integration point for a real calendar.
