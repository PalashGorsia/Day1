# Day1 — Booking Agent (Python)

One chat agent for two businesses: a **clinic** (appointments) and **Flourished** flower shop (orders), with a swappable LLM (Gemini by default, via LiteLLM).

```
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env   # then set LLM_MODEL and your API key
python main.py          # terminal chat
uvicorn server:app          # web chat at http://localhost:8000
```

Try: `Book me a dentist slot tomorrow at 5pm` · `I need 20 roses delivered Friday`

- `main.py` — terminal chat + system prompt
- `agent/logic.py` — business rules (clinic + shop)
- `agent/tools.py` — exposes the logic to Claude as tools
- `agent/db.py` — JSON store at `data/db.json` (auto-created)
- `tests/` — `pip install pytest && pytest`
