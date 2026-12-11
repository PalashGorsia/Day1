# Appointment Agent

Claude-powered agent that books appointments on websites through a real browser. Works for healthcare (clinics, dentists, labs) and non-healthcare (salons, restaurants, government, banks, services).

## Setup

    npm install
    npm run setup
    cp .env.example .env   # add ANTHROPIC_API_KEY, then export the vars (e.g. `set -a; . ./.env; set +a`)

## Run

    npm start -- "Book a dentist appointment in Colombo next Tuesday afternoon"
    npm start -- --domain=general "Table for 4 at an Italian restaurant Friday 7pm"

The domain is auto-detected from keywords; `--domain=healthcare|general` overrides it.

## How it works

- `src/agent.ts`: tool-use loop against the Messages API (turn cap 50).
- `src/tools/browser.ts`: Playwright session; each snapshot numbers visible interactive elements so the model clicks by id.
- `src/tools/handlers.ts`: tool execution, `ask_user`, `request_confirmation` approval gate, `save_booking` to `bookings.json`.
- `src/domains.ts`: per-domain system prompts (healthcare adds minimal-PHI, no medical advice, emergency redirect).

## Safety

- Final submit requires explicit approval via `request_confirmation`.
- Agent never enters passwords, card or ID numbers; it hands those steps back to you.
- Browser runs visibly by default (`HEADLESS=false`) so you can watch and intervene.
- Healthcare: do not send real patient data to sites you do not trust; review applicable privacy rules (HIPAA/GDPR/local law) before production use.
