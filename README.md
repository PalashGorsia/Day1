# Day1
AI Training

## Booking Agent

A conversational booking agent that runs one of two businesses — `clinical`
(patient appointments) or `flower_shop` (bouquet orders). The runtime
environment is chosen by the app, not the model.

### 1. Set up

```bash
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

### 2. Configure

Copy the example file and fill in your OpenRouter key:

```bash
cp .env.example .env
```

| Variable | Required | Description |
| --- | --- | --- |
| `OPENROUTER_API_KEY` | yes | OpenRouter API key, used with the free model pinned in `config.py` |
| `ENVIRONMENT` | no | `clinical` (default) or `flower_shop` |

### 3. Run

```bash
python main.py
```

Or pick the other business:

```bash
ENVIRONMENT=flower_shop python main.py
```

Type your message at the `Customer:` prompt; `quit` or `exit` ends the session.
Bookings are saved to `data/bookings.json`, so the agent can look them up in
later runs.

### Project layout

```
config.py              runtime environment + OpenRouter settings
main.py                agent construction and chat loop
playbooks/             business rules passed to the agent as instructions
tools/booking_tools.py availability, booking and lookup tools
data/bookings.json     persisted bookings
```
