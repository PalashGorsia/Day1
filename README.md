# Day1
AI Training

## Booking agent (console)

A Claude-powered agent that books either a **clinic appointment** or a **flower order**, chatting in the terminal.

### Run

```powershell
pip install -r requirements.txt
Copy-Item .env.example .env # then put your key in .env
python main.py              # add --verbose to see each tool call
```

The key is read from `.env` at start-up. `.env` is git-ignored, so never commit your key. An `ANTHROPIC_API_KEY` already set in the shell takes priority over `.env`. Instead of a key, you can also run `ant auth login`; in that case leave `ANTHROPIC_API_KEY` out of `.env`, because a key takes priority over the sign-in.

### How it is built

| File | Role |
|---|---|
| `agent.py` | The agent loop: send the conversation and tools to Claude, run the tools it asks for, send the results back, repeat until it replies. Asks you to confirm before any booking or cancellation. |
| `domain.py` | `Domain`: a system prompt, tool schemas, Python handlers and the tools that need confirmation. |
| `domains/clinic.py` | Doctors, free slots, book / find / cancel appointments. |
| `domains/flower_shop.py` | Catalogue and stock, delivery slots, place / find / cancel orders. |
| `store.py` | Saves bookings to `data/*.json`. |

Requirements, use cases and test cases are in [docs/](docs/README.md).

### Tests

```powershell
pip install -r requirements-dev.txt
python -m pytest            # offline: fixed clock, fake Claude, about 1 second
```

Run this before every commit. Live end-to-end tests against the real API are skipped by default; see [docs/test-cases.md](docs/test-cases.md).

To add a new kind of booking (salon, restaurant table...), write a new file in `domains/` that builds a `Domain`, and add it to `DOMAINS` in `main.py`. The agent loop stays the same.
