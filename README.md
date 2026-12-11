# Day1
AI Training: a clinic appointment agent built on a simple MCP host framework.

The use case comes from the Day 1 session (`isteam's Personal Meeting Room.pdf`):
an **interactive agent** for a clinic. It answers questions about departments and
doctors, books appointments, and **asks for any missing information** instead of
guessing.

```
            ┌────────────── Agent (framework/agent.py) ──────────────┐
 You ─────► │  Brain: Groq, Grok (xAI) or Claude + playbook           │
            │  Body : MCPHost (framework/mcp_host.py) ── MCP client ──┼──stdio──► Clinic MCP server
            └─────────────────────────────────────────────────────────┘           (servers/clinic_server.py)
                                                                                    data/clinic.json
                                                                                    data/appointments.json
```

| Part | File | Role |
|---|---|---|
| Intelligence | `framework/openai_compat_agent.py`, `framework/agent.py` | Tool-use loop with Groq or Grok (both OpenAI-compatible APIs) or Claude. Keeps the conversation so follow-up answers continue the task. `make_agent()` picks one from `.env` |
| MCP host / client | `framework/mcp_host.py` | Starts the MCP servers listed in `mcp_servers.json`, finds their tools, routes calls, asks for approval before risky ones |
| Tools + data | `servers/clinic_server.py` | Clinic department MCP server: `get_today`, `get_clinic_info`, `list_departments`, `list_doctors`, `get_available_slots`, `book_appointment`, `find_appointments`, `cancel_appointment` |
| Playbook | `playbooks/clinic.md` | Tells the agent its runtime environment (clinic) and how to handle requests |
| Web UI | `web_app.py` + `web/index.html` | Browser chat (FastAPI + WebSocket) with Allow/Deny buttons for bookings and a live appointments panel |
| CLI | `main.py` | Same agent in the terminal |

## Run

```bash
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env                     # then put your key in .env:
                                         #   GROQ_API_KEY=gsk_...      (Groq, free tier: https://console.groq.com/keys)
                                         #   XAI_API_KEY=xai-...       (Grok, from https://console.x.ai)
                                         #   or ANTHROPIC_API_KEY=...  (Claude)
python web_app.py                        # open http://127.0.0.1:8000
```

The terminal version also works: `python main.py` (`python main.py --tools` lists the MCP tools without
needing an API key).

### Web UI

- **Left:** clinic details, departments and fees, and the MCP tools the host connected to.
- **Centre:** the chat. Each tool call the agent makes is shown as a grey line. Before
  `book_appointment` or `cancel_appointment` runs, a card shows the details with **Allow / Deny**.
- **Right:** every appointment in `servers/data/appointments.json`. It updates after a booking or a cancellation.
- **New chat** starts a fresh conversation, with a new MCP server process.

Example:

```
You: I have a toothache, can I see someone tomorrow?
  [tool] get_today({}) -> ok
  [tool] list_departments({}) -> ok
  [tool] get_available_slots({"date": "2026-12-12", "department": "DEN"}) -> ok
Agent: Dr. Kavita Joshi (Dental, ₹700) has 10:00, 10:30, 11:00 … free tomorrow.
       Which time suits you? I'll also need your full name and phone number.
```

Before `book_appointment` or `cancel_appointment` runs, the host asks for approval: Allow/Deny
buttons in the web UI, `Allow? [y/N]` in the terminal.

## Choosing the LLM

| Provider | Key in `.env` | Model override | Default model (first one available) |
|---|---|---|---|
| Groq | `GROQ_API_KEY` | `GROQ_MODEL` | `openai/gpt-oss-120b`, `llama-3.3-70b-versatile`, … |
| Grok (xAI) | `XAI_API_KEY` | `GROK_MODEL` | `grok-4.3`, `grok-4`, … |
| Claude | `ANTHROPIC_API_KEY` | none | `claude-opus-5-5` |

The first provider that has a key is used, in the order Groq, Grok, Claude. Set
`LLM_PROVIDER=groq|grok|claude` to choose one yourself. To add another OpenAI-compatible
provider, add an entry to `PROVIDERS` in `framework/openai_compat_agent.py`.

## Extending

- **Another department or business** (for example the florist from the session): write a new
  MCP server under `servers/`, add it to `mcp_servers.json`, and write a playbook.
  You don't need to change the framework.
- **Change the clinic data**: edit `servers/data/clinic.json`.
- Server logs go to `logs/<server>.log`.
