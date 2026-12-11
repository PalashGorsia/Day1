# Unified AI Booking Agent — Clinic & Flourished

A single AI-powered assistant that understands customer intent and handles both:
- **Clinic**: View doctors, book appointments (`CLN-XXXXXX`), list/check bookings, reschedule, and cancel.
- **Flourished (Flower Business)**: Browse the flower catalog, place delivery orders (`FLR-XXXXXX`), list/check orders, update delivery details, and cancel.

## Architecture
- `businesses.json` — Dynamic business & tool registry (`local` SQLite services or external `http` REST APIs)
- `app/main.py` — FastAPI server & REST API (`/api/chat`, `/api/businesses`, `/api/clinic/*`, `/api/flowers/*`, `/api/health`)
- `app/agent/registry.py` — Loads `businesses.json`, generates Gemini tool schemas, and dispatches tools to local or HTTP backends
- `app/agent/orchestrator.py` — Unified session & routing layer (Gemini API with automatic offline/mock fallback)
- `app/agent/gemini_agent.py` — Google Gemini (`google-genai`) function-calling agent
- `app/agent/mock_agent.py` — Offline rule-based + stateful slot-filling agent (works with zero API keys, including dynamic businesses)
- `app/services/http_adapter.py` — Generic REST/webhook adapter for connecting external business systems
- `app/services/clinic_service.py` & `app/services/flower_service.py` — Local SQLite domain services (`app/database.py`)
- `static/index.html` — Web Chat UI + live Clinic & Flourished dashboard

## Quick Start

1. **Create a virtual environment & install dependencies**
   ```bash
   python3 -m venv .venv
   source .venv/bin/activate
   pip install -r requirements.txt
   ```

2. **Configure environment (optional for Gemini mode)**
   ```bash
   cp .env.example .env
   # Add your GEMINI_API_KEY in .env (or leave blank to run in Offline Mock Mode)
   ```

3. **Run the server**
   ```bash
   uvicorn app.main:app --reload
   ```
   Open http://127.0.0.1:8000 in your browser.

4. **Run tests**
   ```bash
   pytest -v
   ```
