# Day 1 – Interactive Booking Agent (Clinic + Florist)

AI Training, Day 1 use case. One conversational agent handles both:
- **CityCare Clinic**: patient appointment bookings
- **Petal & Stem Florist**: flower order bookings

## How it works
An agent is a **brain** (intelligence) plus a **body** (tools).

```
User message
   │
   ▼
[INTELLIGENCE]   detect intent (clinic / florist / unclear) and extract details
   │             (dates, times, doctor, flowers, quantities, name, phone, address…)
   ▼
[DETERMINISTIC]  what's still missing? → ask a follow-up question
   │             all details present?  → show a summary and ask for "yes"
   ▼
[EXECUTION]      tools → SQLite database (check availability, book, look up)
```

### Brains
`agent.py` picks one automatically (`BRAIN=auto`):
| Brain | When it's used |
|---|---|
| **Ollama** (local LLM, default `qwen2.5:7b`) | If Ollama is running on `localhost:11434` |
| **Offline rule-based brain** (`rule_brain.py`) | Otherwise. Needs no LLM, internet or API key. Force it with `BRAIN=rules` |

Both brains use the same tools and the same database.

### Tools (`tools.py`)
| Business | Tool | Purpose |
|---|---|---|
| Clinic | `list_doctors` | Doctors, specialties and working days |
| Clinic | `get_available_slots` | Free times for a doctor on a date |
| Clinic | `book_appointment` | Saves the appointment and returns its ID |
| Florist | `list_flowers` | Catalog with prices (INR) and stock |
| Florist | `check_delivery_slots` | Delivery windows still free on a date |
| Florist | `place_order` | Checks stock, saves the order, returns its ID and total |
| Shared | `get_booking` | Looks up an appointment or order by ID |

The tools enforce the business rules themselves: no past dates, doctor working days, no double booking, stock limits, delivery capacity.

## Files
| File | What it does |
|---|---|
| `agent.py` | Picks the brain, runs the agent loop (LLM mode), terminal chat |
| `rule_brain.py` | Offline brain: intent detection, slot filling, follow-ups, confirmation |
| `tools.py` | Tool functions and the JSON schemas the LLM sees |
| `db.py` | SQLite schema and seed data (doctors, flowers, slots) |
| `app.py` | Streamlit web chat: liquid-glass UI, live Agent Inspector (detected intent, collected and missing details), clickable examples, tool-call log |
| `ui_theme.py` | Liquid-glass CSS and the pointer-tracking effects |

## Run
```powershell
python db.py                 # create or reset bookings.db
python agent.py              # terminal chat (standard library only, no pip needed)
```
Web UI:
```powershell
pip install -r requirements.txt
streamlit run app.py         # http://localhost:8501
```
Optional settings go in `.env` (see `.env.example`): `BRAIN`, `MODEL`, `OLLAMA_URL`.

## Try it
| Scenario | Say |
|---|---|
| Clinic, everything in one message | `I have a toothache, need to see someone tomorrow morning` |
| Florist | `send 12 red roses to my mom on friday` |
| Unclear request | `I want to book something` |
| Pick from a list | `the first one`, `9-12`, `earliest please` |
| Change before confirming | `no` → `make it 10am` |
| Look up a booking | `check my appointment #1` |

## Roadmap
- [x] Intent detection, tools, follow-up questions, confirmation before booking
- [ ] Guardrails: identity ("who are you"), off-topic, medical emergencies, prompt injection, abuse
- [ ] Test suite for failure cases and unpredictable input
- [ ] Smarter understanding: typos, synonyms, corrections, Hinglish
- [ ] Cancel and reschedule
- [ ] LLM plug-in interface and a deterministic / intelligence / execution breakdown doc
