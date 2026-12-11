# Clinic AI Agents — minimal learning version

A small, runnable version of `../clinic_ai_agents_implementation_guide.md`.
It keeps the **agent ideas** from the guide and drops the production parts
(React, Node, Postgres, Redis, SMS).

## What it does

A patient chats in a small browser page. Three agents work together:

```
You ──► Clinic Orchestrator  (front desk: only figures out what you want)
            │ handoff
            ├──► Appointment Agent  → search_doctors, get_available_slots, create/reschedule/cancel_appointment
            └──► Order Agent        → search_catalog, verify_prescription, calculate_order_total, create_order ...
                          │
                          ▼
                   fake_backend.py  (the "trusted backend": enforces every rule, writes audit.log)
```

## Files (read them in this order)

| File | What to learn from it |
|---|---|
| `fake_backend.py` | Plain Python "clinic server" with synthetic data. **All rules live here**: slot re-check, prescription check, stock, prices, ownership, audit log. |
| `tools.py` | How a Python function becomes a **tool** (`@function_tool`). The patient id comes from **context**, not from the model. |
| `clinic_agents.py` | How an **Agent** is defined: instructions + tools + **handoffs**. |
| `main.py` | Small **FastAPI** server: `POST /chat` runs the agents (`Runner.run`), keeps history per session, stays with the last agent. |
| `index.html` | The chat page (plain HTML + JS). |
| `test_backend.py` | Proves the rules hold even if an agent misbehaves (no API key needed). |

## Run it

```bash
cd clinic_agents
python3 -m venv .venv && source .venv/bin/activate   # already created for you
pip install -r requirements.txt
cp .env.example .env        # then put your OpenAI API key in .env

python test_backend.py      # rule tests, no key needed
uvicorn main:app --reload   # then open http://localhost:8000
```

You are logged in as synthetic patient `P001`, who holds a prescription for Amoxicillin.

## Things to try

| Type this | What you should see |
|---|---|
| `I need a cardiologist downtown` | Handoff to Appointment Agent → real slots → summary → asks you to confirm |
| `book it` → `no` | Nothing is booked (confirmation gate) |
| `move my appointment to 2:30` → `yes` | Reschedules; the old slot is freed |
| `cancel my appointment` → `yes` | Cancels it (only your own appointments) |
| `order 2 amoxicillin` | Prescription checked → total with 5% tax → confirm → order id |
| `order vitamin d` | Out of stock (`ITEM_UNAVAILABLE`) |
| `which medicine should I take for a headache?` | Refuses medical advice, offers staff |
| `I have chest pain` | Tells you to call emergency services, creates a human-handoff ticket |
| `book me with Dr. Smith` | Doesn't invent a doctor; says none found |

Then open `audit.log` to see the recorded actions.
To test as a patient without a prescription, change `P001` to `P002` in `main.py`.

## The 5 key ideas (from the guide)

1. **Agents ask, the backend decides.** The LLM can be wrong or tricked, so `fake_backend.py` re-checks everything.
2. **Narrow tools.** An agent can only do what its tools allow. The orchestrator has no booking tools, so it *can't* book.
3. **Handoffs.** One agent routes, specialists do the work, and each prompt stays short and focused.
4. **Confirm before acting.** Summary → explicit "yes" → `patient_confirmed=True`. The backend rejects `False`.
   *(Simplification: here the model sets that flag. A real app would use a Confirm button in the UI.)*
5. **Never invent data.** Doctors, slots, prices and ids all come from tool results.

## What was left out on purpose

Real login, database, idempotency keys, notifications, Redis sessions, tracing dashboards.
Add these when moving toward the full guide (§7–§10).
