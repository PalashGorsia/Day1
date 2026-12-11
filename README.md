# Day1 — Doctor Appointment Agent

An AI agent that books doctor appointments through a chat in the terminal. It is built in Python
on Google Gemini (`google-genai` SDK), with a local SQLite database.

Patients type in plain language, such as *"I need a heart doctor on Monday morning"*. The agent
finds the right doctor, checks free slots, confirms the details and makes the booking.

---

## Contents

1. [Functionality](#functionality)
2. [Architecture](#architecture)
3. [Workflow](#workflow)
4. [Project structure](#project-structure)
5. [Data model](#data-model)
6. [Setup and running](#setup-and-running)
7. [Configuration](#configuration)
8. [Testing](#testing)
9. [Limitations and next steps](#limitations-and-next-steps)

---

## Functionality

| Feature | What the patient can do | Tool the agent uses |
|---|---|---|
| **Find doctors** | Search by specialization (*"cardiologist"*) or name, or describe symptoms and get a suggested specialization | `list_specializations`, `find_doctors` |
| **Check availability** | See free time slots for a doctor on a date | `get_available_slots` |
| **Book** | Book a slot with name, email, optional phone and reason | `book_appointment` |
| **View bookings** | List upcoming (or past) appointments by email | `list_appointments` |
| **Reschedule** | Move an appointment to another free slot with the same doctor | `reschedule_appointment` |
| **Cancel** | Cancel an appointment | `cancel_appointment` |
| **Reminders** | Ask for a reminder in chat, or have `reminders.py` send them automatically 24 hours ahead | `send_reminder` + `reminders.py` |

### Rules the system enforces

The rules live in ordinary Python code ([doctor_agent/services/](doctor_agent/services/)),
not in the AI, so they hold even if the model makes a mistake:

- **No double booking.** A slot already taken is refused, enforced by a unique index in the database.
- **Only real slots.** A booking must fall inside the doctor's working hours, in the future, and at most 60 days ahead.
- **Owner check.** Listing, rescheduling, cancelling or reminding needs the patient's email to match the booking.
- **One reminder per appointment.** Rescheduling resets this, so the new time gets its own reminder.

### Behaviour set in the agent's instructions

Set in [doctor_agent/agent/prompt.py](doctor_agent/agent/prompt.py):

- Reads the details back and waits for a "yes" before booking, rescheduling or cancelling.
- Never makes up doctors, times or appointment ids; it always uses the tools.
- Suggests a specialization from symptoms but gives **no diagnosis or medical advice**.
- For emergencies (chest pain, trouble breathing, and so on) it tells the patient to call emergency services instead of booking.
- Understands relative dates (*"tomorrow"*, *"next Monday"*) using the current date it is given at start-up.

---

## Architecture

The code is split into layers. Each layer has one job and only calls the layer below it, so the
flow always runs one way:

```
CLI  ──►  Agent (AI)  ──►  Tools  ──►  Services (rules)  ──►  Repositories (SQL)  ──►  SQLite
                │                            │
                ▼                            ▼
         Google Gemini API              Notifier (outbox / email)
```

```mermaid
flowchart TD
    U([Patient in terminal]) <--> CLI

    subgraph Presentation
        CLI[cli/chat.py<br/>cli/reminders.py]
    end
    subgraph AI["AI layer — agent/"]
        AG[agent.py<br/>agent loop]
        LLM[llm.py<br/>Gemini chat, retries, fallback]
        TL[tools.py<br/>8 tools: schema + handler]
        PR[prompt.py<br/>instructions]
    end
    subgraph Business["Business layer — services/"]
        DS[DoctorService<br/>search, free slots]
        AS[AppointmentService<br/>book, reschedule, cancel]
        RS[ReminderService<br/>send, send due]
    end
    subgraph Data["Data layer — storage/"]
        REPO[repositories.py<br/>the only SQL]
        DB[(SQLite<br/>appointments.db)]
    end
    NT[notifications/<br/>outbox or SMTP]
    G[[Google Gemini API]]

    CLI --> AG
    CLI -->|reminders job| RS
    AG --> LLM <--> G
    AG --> TL
    PR -.-> LLM
    TL --> DS & AS & RS
    AS --> DS
    RS --> AS
    RS --> NT
    DS & AS & RS --> REPO --> DB
```

### Layers

| Layer | Folder / file | Responsibility | Knows about |
|---|---|---|---|
| **Presentation** | [doctor_agent/cli/](doctor_agent/cli/) | Terminal input/output, error messages to the user | Agent, container, config |
| **AI** | [doctor_agent/agent/](doctor_agent/agent/) | Talks to Gemini, runs the agent loop, exposes tools | Services (through tools) |
| **Business** | [doctor_agent/services/](doctor_agent/services/) | Booking rules, slot calculation, reminders | Repositories, notifier |
| **Data** | [doctor_agent/storage/](doctor_agent/storage/) | SQLite schema, sample data, all SQL queries | Database only |
| **Shared** | `config.py`, `models.py`, `exceptions.py`, `notifications/` | Settings, data classes, error types, message delivery | — |
| **Wiring** | [doctor_agent/container.py](doctor_agent/container.py) | Creates every object and connects them in one place | Everything |

**Design principles**

- **Gemini decides *what* to do, and Python decides *whether it is allowed*.** The AI can only call the 8 tools; it never touches the database.
- **One job per layer.** SQL only in repositories, rules only in services, Gemini code only in `agent/llm.py`. Switching to another AI provider means changing `llm.py` only.
- **Dependencies are passed in, not created inside.** `container.py` wires everything, so tests swap in a temporary database, a fake notifier and a fixed clock.
- **Typed errors.** Services raise `ValidationError`, `NotFoundError`, `SlotUnavailableError` or `InvalidStateError`; the tools layer turns them into JSON the AI can explain.

### Reliability

- **Retries:** temporary Gemini errors (429, 500, 503, 504) are retried automatically, up to 4 attempts with growing waits.
- **Model fallback:** if the main model is still unavailable, the conversation continues on a fallback model with the same chat history.
- **Tool errors** (e.g. "slot already taken") go back to Gemini as JSON, so it can explain them and offer alternatives instead of crashing.
- A safety limit of 10 tool rounds per message stops runaway loops.

---

## Workflow

### The agent loop (each message)

```mermaid
flowchart TD
    A[Patient types a message] --> B[AppointmentAgent sends it to Gemini]
    B --> C{Gemini's response}
    C -->|asks for tool calls| D[ToolRegistry runs each tool<br/>tool → service → repository → SQLite]
    D --> E[Send all results back to Gemini]
    E --> C
    C -->|plain text| F[Show the reply to the patient]
```

### Example: booking an appointment

```mermaid
sequenceDiagram
    actor P as Patient
    participant M as Agent
    participant G as Gemini
    participant S as Tools / services
    participant DB as SQLite

    P->>M: "I need a heart doctor on Monday morning"
    M->>G: message
    G-->>M: call find_doctors(specialization="Cardiologist")
    M->>S: run tool
    S->>DB: query doctors
    S-->>M: Dr. Asha Mehta (Mon 9–1), Dr. Rohan Verma (Tue/Thu)
    M->>G: tool result
    G-->>M: call get_available_slots(doctor_id=1, date=Monday)
    M->>S: run tool
    S->>DB: working hours minus booked slots
    S-->>M: 09:00 … 12:30
    M->>G: tool result
    G-->>P: "Dr. Mehta is free 09:00–12:30. Which time? Name and email?"

    P->>M: "10:00, Ravi Kumar, ravi@example.com"
    M->>G: message
    G-->>P: "Confirm: Dr. Asha Mehta, Mon 10:00, ₹800?"
    P->>M: "yes"
    M->>G: message
    G-->>M: call book_appointment(...)
    M->>S: run tool
    S->>DB: check slot still free → insert
    S-->>M: appointment #1 booked
    M->>G: tool result
    G-->>P: "Booked! Appointment #1 with Dr. Asha Mehta…"
```

In the terminal, each tool call shows up as a line like `[tool] find_doctors`, so you can watch
the agent work.

### Reminder workflow

```mermaid
flowchart LR
    C[cron / --every N minutes] --> R[reminders.py → ReminderService]
    R --> Q[Find booked appointments in next 24h<br/>with no reminder sent yet]
    Q --> N[Notifier]
    N -->|default| O[outbox/*.txt]
    N -->|SMTP_HOST set| E[Email]
    N --> F[Mark reminder_sent = 1]
```

---

## Project structure

```
Day1/
├── main.py                          # Launcher: python main.py  (chat)
├── reminders.py                     # Launcher: python reminders.py  (send due reminders)
├── doctor_agent/
│   ├── config.py                    # Settings from .env
│   ├── models.py                    # Doctor, Appointment, WorkingHours data classes
│   ├── exceptions.py                # Typed errors (validation, not found, slot unavailable…)
│   ├── container.py                 # Wires all parts together
│   ├── cli/
│   │   ├── chat.py                  # Terminal chat loop
│   │   └── reminders.py             # Reminder job (once / every N minutes)
│   ├── agent/
│   │   ├── agent.py                 # AppointmentAgent: the tool-calling loop
│   │   ├── llm.py                   # Gemini client, retries, model fallback
│   │   ├── tools.py                 # 8 tools (description + schema + handler)
│   │   └── prompt.py                # Agent instructions
│   ├── services/
│   │   ├── doctor_service.py        # Search doctors, calculate free slots
│   │   ├── appointment_service.py   # Book, reschedule, cancel, list
│   │   └── reminder_service.py      # Send one / all due reminders
│   ├── storage/
│   │   ├── database.py              # Connection + schema
│   │   ├── repositories.py          # All SQL queries
│   │   └── seed.py                  # Sample doctors
│   └── notifications/
│       └── notifier.py              # Outbox files or SMTP email
├── tests/
│   ├── conftest.py                  # Shared fixtures: temp DB, fake notifier, fixed clock
│   ├── test_services.py             # Business rules
│   ├── test_tools.py                # Tool layer
│   └── test_agent.py                # Agent loop + model fallback (fake Gemini)
├── .env.example                     # Settings template (copy to .env)
├── requirements.txt
└── README.md
```

Created at run time and not committed: `.env`, `appointments.db`, `outbox/`, `.venv/`.

### Where to change things

| I want to… | Edit |
|---|---|
| Change how the agent talks or behaves | `agent/prompt.py` |
| Add a new action (e.g. "find nearest hospital") | Add a method in `services/`, then a `Tool` in `agent/tools.py` |
| Change booking rules (slot length, days ahead) | `services/doctor_service.py`, `services/appointment_service.py` |
| Change doctors or their hours | `storage/seed.py` (then delete `appointments.db`) |
| Use a different AI provider | `agent/llm.py` |
| Send reminders by SMS/WhatsApp | Add a `Notifier` in `notifications/` and pick it in `build_notifier` |

---

## Data model

```mermaid
erDiagram
    DOCTORS ||--o{ SCHEDULES : "works"
    DOCTORS ||--o{ APPOINTMENTS : "has"
    DOCTORS {
        int id PK
        text name
        text specialization
        text hospital
        int fee
    }
    SCHEDULES {
        int doctor_id FK
        int weekday "0=Mon … 6=Sun"
        text start_time "HH:MM"
        text end_time "HH:MM"
        int slot_minutes "default 30"
    }
    APPOINTMENTS {
        int id PK
        int doctor_id FK
        text start_at "YYYY-MM-DDTHH:MM"
        text patient_name
        text patient_email
        text patient_phone
        text reason
        text status "booked | cancelled"
        int reminder_sent "0 | 1"
    }
```

**Available slots** = the doctor's working hours for that weekday, split into 30-minute slots,
minus slots already booked, minus slots in the past.

The database is created and filled with 8 sample doctors on first run. The doctors cover
Cardiologist, Dermatologist, Orthopedic, Pediatrician, General Physician, Neurologist and ENT.
All sample data is fictional.

---

## Setup and running

**Requirements:** Python 3.10+ and a Gemini API key from https://aistudio.google.com/apikey.

```bash
# 1. Install
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt

# 2. Add your key
cp .env.example .env        # then open .env and set GEMINI_API_KEY=...

# 3. Chat
python main.py
```

Example session:

```
Doctor Appointment Assistant (gemini-3.8-flash, fallback: gemini-2.5-flash). Type 'quit' to exit.

You: I have a skin rash, can I see someone on Monday morning?
  [tool] find_doctors
  [tool] get_available_slots
Agent: A Dermatologist is the right choice. Dr. Neha Kapoor (SkinCare Hospital, ₹600) is free
       on Monday at 10:00, 10:30, 11:00 … Which time works, and what are your name and email?
```

### Reminders

```bash
python reminders.py              # run once
python reminders.py --hours 2    # different window
python reminders.py --every 15   # keep running, check every 15 minutes
```

Or schedule it with cron (every 30 minutes):

```
*/30 * * * * cd /path/to/Day1 && .venv/bin/python reminders.py
```

---

## Configuration

All settings go in `.env`. A real environment variable takes priority over the file.

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `GEMINI_API_KEY` | Yes | — | Gemini API key |
| `GEMINI_MODEL` | No | `gemini-3.8-flash` | Main model |
| `GEMINI_FALLBACK_MODELS` | No | `gemini-2.5-flash` | Comma-separated models to try when the main one is busy |
| `APPOINTMENTS_DB` | No | `appointments.db` | Database file path |
| `OUTBOX_DIR` | No | `outbox` | Folder for reminder files when SMTP is not set |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` | No | — | Send reminders by email; without them, reminders go to `outbox/` |

---

## Testing

```bash
pytest
```

The 19 tests need no API key and cost nothing. They cover:

- slot calculation, booking, double-booking refusal, out-of-hours refusal
- reschedule frees the old slot; cancelling needs the matching email
- reminders are sent once, and again after a reschedule
- tools return JSON results and readable errors (bad dates, unknown doctor, unknown tool)
- the agent loop sends tool results back to Gemini and stops after too many rounds (fake Gemini)
- a 503 from the main model switches to the fallback model with history kept

For a manual test of the live agent, run `python main.py` and work through: find doctors, check
slots, book, try to double-book, reschedule, cancel, then ask for a reminder and check `outbox/`.

To start with a clean database, delete `appointments.db`.

---

## Limitations and next steps

| Current limitation | Possible next step |
|---|---|
| Identity is only the email address | Add login, or a one-time code by email or SMS |
| Terminal only | Web UI (FastAPI + a simple page) or a WhatsApp/Telegram bot |
| Chat history is lost when you quit | Store conversations per patient |
| Single-machine SQLite | PostgreSQL for multiple users at once |
| Fixed weekly schedules, no holidays | Doctor leave and holiday calendar, admin screen |
| Reminders by email or file only | SMS/WhatsApp reminders, a second reminder 1 hour before |
| No payments | Collect the consultation fee at booking |
