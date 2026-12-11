# Clinic Appointment Booking

A patient describes their problem, gets routed to the right specialty, picks a
doctor and an open slot, and books it, either by chatting with an AI assistant
or through a step-by-step form. Dermatology is the only specialty seeded for now.

| Layer    | Tech                                                                 |
|----------|----------------------------------------------------------------------|
| API      | FastAPI                                                              |
| Agent    | LangGraph (agent ⇄ tools loop) + LangChain tools; Groq or Hugging Face model |
| Database | SQLAlchemy: Postgres in Docker, SQLite fallback for quick local runs |
| UI       | React (Vite), served by nginx in Docker                              |

## Project layout

```
backend/
  main.py          FastAPI routes
  config.py        settings from env / .env
  db.py            engine, sessions, table creation, seed data, slot generation
  models.py        SQLAlchemy ORM models
  schemas.py       Pydantic request/response models
  repository.py    all booking queries (used by both the API and the agent)
  agent/
    llm.py         chat model factory: Groq (ChatGroq) or Hugging Face (ChatHuggingFace)
    tools.py       LangChain tools wrapping repository.py
    graph.py       LangGraph StateGraph + system prompt, per-session memory
frontend/
  src/api.js       API client (calls /api/*)
  src/components/  ChatAssistant, BookingWizard, MyAppointments
docker-compose.yml db (Postgres) + backend + frontend
```

## Configure

```bash
cp .env.example .env   # then set GROQ_API_KEY (and TZ for your clinic)
```

`LLM_PROVIDER` picks the model backend:

- `groq` (default): free tier, get a key at https://console.groq.com/keys.
  Model `openai/gpt-oss-120b`, change with `GROQ_MODEL_ID`.
- `huggingface` (optional): add `HUGGINGFACEHUB_API_TOKEN=hf_...` to `.env`; needs
  Inference Provider credits. Model `Qwen/Qwen2.5-72B-Instruct`, change with `HF_MODEL_ID`.

Either way the model must support tool calling.

## Run with Docker (Postgres)

```bash
docker compose up --build
```

- App: http://localhost:3000
- API docs: http://localhost:8000/docs
- Postgres: localhost:5433 (clinic/clinic)

Host ports are configurable with `POSTGRES_HOST_PORT`, `API_PORT` and `WEB_PORT`.

Tables are created and seeded on API startup; slots for the next 7 days (Mon–Sat)
are topped up on every start.

## Run locally (no Docker)

```bash
conda create -n clinic-booking python=3.11 -y
conda activate clinic-booking
pip install -r requirements.txt
docker compose up -d db                      # Postgres on localhost:5433
uvicorn backend.main:app --reload            # uses DATABASE_URL from .env

cd frontend && npm install && npm run dev    # http://localhost:5173, proxies /api to :8000
```

`.env` points `DATABASE_URL` at that Postgres, so local and Docker runs share one
database. Remove `DATABASE_URL` to fall back to a throwaway SQLite file at `data/clinic.db`.

## API

| Method | Path                               | Purpose                                  |
|--------|------------------------------------|------------------------------------------|
| GET    | `/specialties`                     | All specialties                          |
| GET    | `/specialties/suggest?symptoms=`   | Keyword-based specialty suggestions      |
| GET    | `/doctors?specialty=`              | Doctors, optionally by specialty         |
| GET    | `/doctors/{id}/slots?date=`        | Open future slots (optional YYYY-MM-DD)  |
| POST   | `/appointments`                    | Book a slot (409 if already taken)       |
| GET    | `/appointments?phone=`             | Appointments for a phone number          |
| POST   | `/chat`                            | `{session_id, message}` → agent reply    |

## Adding a specialty

Add entries to `SEED_SPECIALTIES` and `SEED_DOCTORS` in `backend/db.py` and restart.
Seeding is idempotent, and the agent and UI pick it up automatically.

## Known limitations / next steps

- Chat memory lives in process (`InMemorySaver`), so it resets on restart. Use a
  Postgres checkpointer (`langgraph-checkpoint-postgres`) to persist it.
- No auth: appointments are looked up by phone number only.
- No cancel/reschedule yet.
- Schema changes need a migration tool (Alembic) once there's real data.
