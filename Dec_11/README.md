# Dec 11 — Care & Bloom: Clinic & Flower Booking AI Agent

An interactive AI booking agent built specifically for **Clinic Appointment Booking** and **Flower Order Booking**:

- **Interactive Missing-Info & Clarification Loop**: Accepts partial requests, checks live backend availability/stock, asks for missing or invalid details, and confirms before booking.
- **Service Context Toggle (`All Services` | `Clinic` | `Flower Shop`)**: Automatically scopes intent when embedded inside Clinic or Flower Shop workflows, or disambiguates generic requests when serving both.
- **Playbook-Guided Validation**: Uses [`playbooks/clinic_playbook.md`](playbooks/clinic_playbook.md) and [`playbooks/florist_playbook.md`](playbooks/florist_playbook.md) to enforce slot availability, stock limits, valid dates, and customer details.
- **Gemini 3.8 Flash + Offline Playbook Fallback**: Configured via `.env` (`GEMINI_API_KEY` & `GEMINI_MODEL=gemini-3.8-flash`), with built-in local playbook intelligence when offline or without network access.

## Quick Start

### 1. Start the Clinic & Flower Booking Web App
```bash
cd "/home/shivamkumar/Agentic ai/Dec_11"
python3 web_app.py
```
Open `http://127.0.0.1:8000` in your browser.

### 2. Run in CLI Mode
```bash
python3 main.py --env auto
```

### 3. Run Automated Tests
```bash
python3 -m unittest discover -s tests -v
```
