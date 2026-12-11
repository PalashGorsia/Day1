# Multi-Agent Chatbot Demo (Orders + Appointments)

Minimal, easy-to-explain demo of a **Supervisor + 2 Specialist Agents** chatbot built with **OpenAI Agents SDK**, **FastAPI**, **MongoDB**, **Pydantic**, and **React + Vite**.

- **Supervisor Agent**: Understands user intent and hands off to the right specialist.
- **Order Agent**: Handles any item order (demo includes *forest flowers* and *medicine*) with real MongoDB stock checks, pricing, and atomic stock updates.
- **Appointment Agent**: Searches doctors, checks real open MongoDB slots, and atomically books/cancels appointments.

See [docs/HOW_IT_WORKS.md](docs/HOW_IT_WORKS.md) for a walkthrough of how data moves between agents and MongoDB.

## Run Locally

1. **Start MongoDB** on `mongodb://127.0.0.1:27017`
2. **Start Backend**
   ```bash
   cd backend
   cp .env.example .env   # add your OPENAI_API_KEY in backend/.env
   .venv/bin/uvicorn app.main:app --reload --port 8000
   ```
3. **Start Chatbot UI**
   ```bash
   cd frontend
   npm run dev
   ```
   Open `http://localhost:5173`.

## Run Tests

```bash
cd backend
.venv/bin/pytest -v
```
