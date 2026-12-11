# Day1
AI Training

## General-purpose agent (LangGraph + Claude SDK)

You type any request. A router works out what kind of request it is, and the matching
specialist agent handles it with its own tools, then replies.

```
START -> router -> booking <-> tools -> END    (appointments: services, availability, book, find, cancel)
                -> florist <-> tools -> END    (flower shop: catalog, place / track / update orders)
                -> general           -> END    (anything else)
```

- **Claude calls**: all made with the official `anthropic` Python SDK (`agent/claude.py`).
  Tools are plain Python functions with the SDK's `@beta_tool` decorator, which builds
  their schemas from the type hints and docstrings.
- **Router**: one structured-output call (`client.beta.messages.parse`) that picks a
  specialist from the conversation so far, so follow-ups ("make it 3pm instead") stay with
  the same specialist.
- **Specialists**: a Claude call with the domain's system prompt and tools. When Claude asks
  for tools, the `tools` node runs them and sends the results back, until Claude answers.
  Specialists come from the registry in `agent/domains.py`.
- **Memory**: a LangGraph checkpointer keeps each conversation by `thread_id`.
- **Data**: bookings and orders are saved as JSON in `data/`.

### Run it

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
ant auth login              # or: cp .env.example .env and put an API key in it
.venv/bin/uvicorn server:app --port 8000     # web chat at http://localhost:8000
.venv/bin/python main.py                     # or chat in the terminal
```

The web page shows which specialist answered and every tool the agent called.

Example:

```
You: I want a haircut appointment tomorrow at 11am
[booking] Agent: Sure. What name and phone number should I book it under?
You: Arvind, 9876543210
[booking] Agent: Booked APT-0001: haircut for Arvind on 2026-12-12 at 11:00.
You: Also send 2 red rose bouquets to 12 MG Road on Friday
[florist] Agent: Order ORD-0001 placed: 2 x red roses bouquet, total Rs 2400 ...
```

### Add a new business

1. Write its tools in `agent/tools/<name>.py` (plain functions with `@beta_tool`).
2. Add a `Domain(...)` entry in `agent/domains.py` with a one-line description.

The router picks it up from the description. You don't need to change the graph.

### Tests

```bash
.venv/bin/python -m pytest -q
```

The tests run the real graph and the real SDK client against a fake Claude API server, so they
need no API key and check exactly what gets sent.

### Model

Uses `claude-opus-5-5` by default (set `AGENT_MODEL` to change it), with server-side refusal
fallbacks turned on (`agent/claude.py`).
