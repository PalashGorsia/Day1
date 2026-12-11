# Smart Booking Assistant (Gemini | Clinic & Florist)

A unified, Gemini-powered interactive booking agent in `11_Dec` that understands user intent directly from chat and handles both **Clinic Appointment Bookings** and **Florist ("Flourished") Flower Orders** in one interface.

## How It Works

1. **Chat-Driven Intent Understanding**: Gemini reads the conversation history and both domain playbooks (`playbooks/clinic.json`, `playbooks/florist.json`) to understand whether the user wants a clinic appointment, a flower order, or needs clarification.
2. **Playbook Validation & Retry Loop**: Uses `validate_booking_inputs` against live SQLite data to catch missing fields, booked slot conflicts, or insufficient stock, looping interactively until valid.
3. **Unified Interface**: No separate clinic/florist tabs—the results panel dynamically adapts to show matching doctors/slots or flower inventory and recent bookings.
4. **Separated Read & Write Tools**:
   - Shared: `set_conversation_context`, `validate_booking_inputs`
   - Clinic: `list_doctors`, `get_available_slots`, `list_appointments`, `book_appointment`, `cancel_appointment`
   - Florist: `list_flowers`, `check_inventory`, `list_orders`, `create_flower_order`, `cancel_flower_order`

## Quick Start

1. Ensure `GEMINI_API_KEY` is set in `11_Dec/.env`.
2. Start the FastAPI app:
   ```bash
   cd /home/tathagattulsi/Music/python/AI_Native/11_Dec
   python3 -m uvicorn app.server:app --reload --port 8000
   ```
3. Open `http://127.0.0.1:8000` (or run `python3 cli.py` for the terminal CLI).

## Run Tests

```bash
cd /home/tathagattulsi/Music/python/AI_Native/11_Dec
python3 -m pytest -v
```
