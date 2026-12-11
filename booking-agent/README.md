# Booking Agent: CareWell Clinic + Bloom Florist

One AI assistant that handles two kinds of bookings:
- **Clinic**: patients describe symptoms, get the right specialist, book / reschedule / cancel appointments.
- **Florist**: customers get bouquet recommendations, check delivery, place / change / cancel orders.

## Setup (macOS)
    cd booking-agent
    python3.15 -m venv .venv          # use your installed version
    source .venv/bin/activate
    pip install -r requirements.txt
    cp .env.example .env              # put your ANTHROPIC_API_KEY in .env
    python generate_data.py           # (re)create the sample CSVs with current dates

## Run
    python tests/test_offline.py      # 35 checks, no API key needed
    python chat.py                    # chat in the terminal (/debug shows tool calls)
    uvicorn app:app --reload          # web chat at http://localhost:8000, API docs at /docs
    python evals/run_evals.py         # live scenarios against Claude (uses your key)

Test identity: phone **9876500001** = Amit Sharma (patient P001 and customer C001).

## Architecture
    user message
      -> intelligence layer (code): emergency triage (hard stop) + domain router hint
      -> agent loop (Claude + tools)
           shared : find_person, register_person, get_profile, parse_date, confirm_action, discard_action
           clinic : suggest_specialty, find_available_slots, book/reschedule/cancel_appointment, list_appointments
           florist: search_catalog, recommend_bouquet, check_delivery, create/modify/cancel_order, track_order
      -> write tools only create a *proposal*; confirm_action saves it, and only in a later user turn

## Files
| File | Purpose |
|---|---|
| config.py | settings, `now()` (set BOOKING_NOW to freeze time) |
| db.py | CSV database helpers (swap for Postgres later) |
| intelligence.py | router, triage, date parsing, specialty mapping, slot ranking, bouquet recommender, substitutes, validation, personalization |
| actions.py | confirm-before-write mechanism |
| tools_shared.py / tools_clinic.py / tools_florist.py | tool schemas + implementations |
| agent.py | system prompt, sessions, agent loop |
| chat.py / app.py / static/index.html | terminal chat, API, web chat page |
| generate_data.py | sample data generator |
| data/*.csv | doctors, patients, appointments, symptom_specialty_map, flowers, bouquets, customers, orders, delivery_zones |
| tests/, evals/ | offline tests and live evaluations |

## Moving to production
- Replace db.py with a real database (Postgres + SQLAlchemy); keep the same function names.
- Store sessions in Redis instead of memory.
- Add authentication (OTP to the phone number) before showing personal data.
- Add payments for flower orders and SMS/WhatsApp confirmations.
