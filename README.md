# Booking agent: clinic appointments and florist orders

Live Link: https://mundanely-harbourless-fran.ngrok-free.dev/

An interactive agent built as in the 11 Dec session:

- **Brain**: a language model understands what the person wants: Claude (`claude-opus-5-5`, default) or a free model (Ollama, Groq, Gemini, OpenRouter). See *Choosing the model*.
- **Body**: an MCP server (`mcp_server/server.py`) has the tools that read real data and make bookings.
- **Playbook**: the system prompt in `agent.py` says how to work: find out what the person wants, look up real options, ask for missing details, confirm, then book.

The agent asks for what is missing. For example: *"Book me a dentist tomorrow"* → it checks the date, finds a dental clinic and its free times, then asks for a time, the patient's name and a phone number.

## Folder

| File | What it is |
|---|---|
| `core.py` | The agent loop: playbook, model ↔ MCP tools, Allow/Decline stop |
| `llm.py` | Model providers (Claude, or free OpenAI-compatible ones) |
| `agent.py` | Terminal chat |
| `mcp_server/server.py` | MCP server (official `mcp` Python SDK, `MCPServer`). Its tools depend on the runtime |
| `mcp_server/providers.py` | Data layer. Clinic data comes from a feed standing in for third-party clinic systems |
| `data/clinics.json` | Sample third-party clinic feed: 3 clinics, 6 doctors, hours, fees |
| `data/florist.json` | Sample florist catalogue, stock and delivery windows |
| `data/bookings.db` | Created on first booking (SQLite) |
| `test_tools.py` | Checks every tool through a real MCP connection (no Claude call, uses a temporary database) |

## Choosing the model

Set `LLM_PROVIDER` (and `LLM_API_KEY` / `LLM_MODEL` where needed) before starting `agent.py` or `web_app.py`. The model code is in `llm.py`; the agent loop is in `core.py`.

| Provider | Cost | Setup |
|---|---|---|
| `claude` (default) | paid | `ant auth login` or `ANTHROPIC_API_KEY` |
| `ollama` | free, runs on this machine | install Ollama, `ollama pull qwen2.5:7b`, then `LLM_PROVIDER=ollama`. CPU-only is slow |
| `groq` | free tier | key from console.groq.com → `LLM_PROVIDER=groq LLM_API_KEY=...` (default model `openai/gpt-oss-120b`) |
| `gemini` | free tier | key from aistudio.google.com → `LLM_PROVIDER=gemini LLM_API_KEY=...` (default `gemini-2.5-flash`) |
| `openrouter` | some free models | `LLM_PROVIDER=openrouter LLM_API_KEY=... LLM_MODEL=<a model id ending in :free>` |
| `openai-compatible` | any | `LLM_BASE_URL=... LLM_MODEL=...` (and `LLM_API_KEY` if needed) |

Example: `LLM_PROVIDER=groq LLM_API_KEY=gsk_... .venv/bin/python web_app.py`

Free-tier limits and model names change often; check the provider's site. Smaller free models are worse at multi-step tool use than Claude, so expect more retries.

## Runtime: which software the agent is running inside

```bash
python agent.py --app clinic    # clinic tools only
python agent.py --app florist   # florist tools only
python agent.py                 # auto: both; the agent works out the intent and asks if unclear
```

The MCP server reads `BOOKING_APP` and exposes only the matching tools. The agent also gets the runtime in its prompt.

## Setup

```bash
cd ~/Downloads/booking-agent
uv venv .venv && uv pip install --python .venv/bin/python -r requirements.txt
#   (or: python3 -m venv .venv && .venv/bin/pip install -r requirements.txt)

ant auth login        # or: export ANTHROPIC_API_KEY=...
.venv/bin/python test_tools.py      # tools check, no Claude needed
.venv/bin/python agent.py --app clinic
```

### Web chat (normal user interface)

```bash
.venv/bin/python web_app.py      # then open http://127.0.0.1:8765  (PORT=... to change)
```

`web_app.py` is the MCP host: on start it launches one MCP server per runtime (clinic, florist, auto) and keeps a separate conversation for each browser tab. The page (`web/index.html`) has Clinic / Florist / Auto tabs, example prompts and a small row for each tool call that you can expand. Before a booking, cancellation or order runs, it shows an **Allow / Decline** card. Restart it after `ant auth login` so it picks up the credentials.

Options: `--quiet` hides the tool calls. For Claude, `AGENT_EFFORT` (default `medium`) sets the effort level.

## Tools

| Clinic | Florist |
|---|---|
| `search_clinics(city, specialty)` | `list_flower_products(occasion, max_price)` |
| `list_doctors(clinic_id, specialty)` | `get_delivery_windows(date)` |
| `get_free_slots(doctor_id, date)` | `place_flower_order(...)` |
| `book_appointment(...)` | `get_flower_order(reference)` |
| `get_appointment(reference)` | |
| `cancel_appointment(reference)` | |

Both runtimes also get `get_runtime_context()` (the app, today's date and the time).

## Safety

- `book_appointment`, `cancel_appointment` and `place_flower_order` always ask in the terminal (`Allow? (y/n)`) before they run, whatever the model decides. This check is in the code, not only in the prompt.
- The server checks every booking again: free slot, date not in the past, phone number, delivery city, stock. Errors go back to the agent so it can explain them and offer another option.
- If Claude declines a request for safety reasons, the API retries it on a fallback model (`fallbacks="default"`, beta `server-side-fallback-2026-07-01`). To turn this off, remove those two lines in `agent.py`.

## Connecting a real clinic system

Write a class with the same methods as `ClinicProvider` in `mcp_server/providers.py` (`list_clinics`, `list_doctors`, `free_slots`, `book`, `get`, `cancel`) that calls the clinic's API, and return it from `get_clinic_provider()`. The tools and the agent stay the same. Keep API keys in environment variables, not in the code.
