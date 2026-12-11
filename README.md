# Clinic Agents (Appointment + Order booking)

Python + Google Gemini: `gemini-3.5-flash-lite` routes, `gemini-3.5-flash` runs the agents (free tier works; it pauses automatically when rate-limited). A front-desk **router** sends each patient to:
- **Appointment Agent**: book / view / reschedule / cancel doctor appointments
- **Order Agent**: order medicines & lab tests, check status, cancel
Agents can **transfer** to each other and **escalate to staff** (no medical advice).

## Setup (2 min)
```bash
cd ~/Desktop/clinic-agents
source .venv/bin/activate          # or: python3 -m venv .venv && pip install -r requirements.txt
cp .env.example .env               # put your Gemini API key (aistudio.google.com/apikey) in .env as GEMINI_API_KEY
python -m clinic.db                # (re)create demo database
```

## Run
- Terminal chat: `python chat.py --debug` (shows tool calls)
- Web chat + API: `uvicorn app:app --reload` → open http://127.0.0.1:8000
  - `POST /chat` `{"message": "...", "session_id": "..."}`
  - `GET /admin/appointments`, `GET /admin/orders`

## Structure
```
clinic/db.py      SQLite schema + demo data (4 doctors, 7 days of slots, medicines, lab tests)
clinic/tools.py   Tool functions + JSON schemas (all validation & business rules live here)
clinic/agents.py  Router, Appointment agent, Order agent, agent loop
chat.py           Terminal chat
app.py            FastAPI server + simple web UI
```

## Demo script
1. "Hi, I want to see a skin doctor tomorrow evening" → pick a slot → give name/phone → "yes"
2. "Also I need 2 strips of paracetamol, home delivery" → transfers to Order Agent
3. "What's the status of order 1?"

## Production notes
Patient data is PHI: host it yourself, use a paid Gemini tier (the free tier may use prompts for training) and sign a BAA if HIPAA applies, swap SQLite for
Postgres, store sessions in Redis/DB, add auth on /admin, and log every tool call for audit.
