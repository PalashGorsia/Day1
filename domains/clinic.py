"""Clinic appointment booking: doctors, free slots, book / find / cancel."""

from datetime import date, datetime, time, timedelta

from domain import Domain
from store import JsonStore

store = JsonStore("clinic_appointments.json")

DOCTORS = {
    "D1": {"name": "Dr. Asha Rao", "specialty": "General Physician", "fee_inr": 500},
    "D2": {"name": "Dr. Vikram Mehta", "specialty": "Dermatologist", "fee_inr": 800},
    "D3": {"name": "Dr. Neha Kulkarni", "specialty": "Pediatrician", "fee_inr": 600},
    "D4": {"name": "Dr. Sameer Joshi", "specialty": "Orthopedic", "fee_inr": 900},
}

OPEN, CLOSE = time(9, 0), time(17, 0)
LUNCH_START, LUNCH_END = time(13, 0), time(14, 0)
SLOT_MINUTES = 30
BOOKING_WINDOW_DAYS = 30


# ---------- helpers ----------

def _parse_date(value: str) -> date:
    try:
        day = datetime.strptime(value, "%Y-%m-%d").date()
    except ValueError:
        raise ValueError(f"'{value}' is not a valid date. Use YYYY-MM-DD.")
    today = date.today()
    if day < today:
        raise ValueError(f"{value} is in the past.")
    if day > today + timedelta(days=BOOKING_WINDOW_DAYS):
        raise ValueError(f"Bookings open only {BOOKING_WINDOW_DAYS} days ahead.")
    if day.weekday() == 6:
        raise ValueError(f"The clinic is closed on Sundays ({value}).")
    return day


def _doctor(doctor_id: str) -> dict:
    if doctor_id not in DOCTORS:
        raise ValueError(f"Unknown doctor_id '{doctor_id}'. Call list_doctors first.")
    return DOCTORS[doctor_id]


def _all_slots(day: date) -> list[str]:
    slots, current = [], datetime.combine(day, OPEN)
    end = datetime.combine(day, CLOSE)
    while current < end:
        t = current.time()
        if not (LUNCH_START <= t < LUNCH_END):
            slots.append(t.strftime("%H:%M"))
        current += timedelta(minutes=SLOT_MINUTES)
    # Don't offer slots that have already started today.
    if day == date.today():
        now = datetime.now().strftime("%H:%M")
        slots = [s for s in slots if s > now]
    return slots


def _free_slots(doctor_id: str, day: date) -> list[str]:
    taken = {
        a["time"]
        for a in store.load()
        if a["doctor_id"] == doctor_id and a["date"] == day.isoformat() and a["status"] == "booked"
    }
    return [s for s in _all_slots(day) if s not in taken]


# ---------- tool handlers (plain Python; Claude never runs code itself) ----------

def list_doctors() -> dict:
    return {"doctors": [{"doctor_id": k, **v} for k, v in DOCTORS.items()]}


def get_available_slots(doctor_id: str, date: str) -> dict:
    doc = _doctor(doctor_id)
    day = _parse_date(date)
    return {"doctor": doc["name"], "date": day.isoformat(), "free_slots": _free_slots(doctor_id, day)}


def book_appointment(doctor_id: str, date: str, time: str, patient_name: str, phone: str, reason: str) -> dict:
    doc = _doctor(doctor_id)
    day = _parse_date(date)
    if time not in _free_slots(doctor_id, day):
        raise ValueError(f"{time} on {date} is not free for {doc['name']}. Check get_available_slots again.")
    records = store.load()
    appointment = {
        "appointment_id": store.next_id("APT"),
        "doctor_id": doctor_id,
        "doctor": doc["name"],
        "date": day.isoformat(),
        "time": time,
        "patient_name": patient_name,
        "phone": phone,
        "reason": reason,
        "fee_inr": doc["fee_inr"],
        "status": "booked",
    }
    records.append(appointment)
    store.save(records)
    return {"confirmed": True, "appointment": appointment}


def find_appointments(phone: str) -> dict:
    found = [a for a in store.load() if a["phone"] == phone and a["status"] == "booked"]
    return {"appointments": found}


def cancel_appointment(appointment_id: str) -> dict:
    records = store.load()
    for a in records:
        if a["appointment_id"] == appointment_id and a["status"] == "booked":
            a["status"] = "cancelled"
            store.save(records)
            return {"cancelled": True, "appointment_id": appointment_id}
    raise ValueError(f"No active appointment with id '{appointment_id}'.")


# ---------- tool schemas sent to Claude ----------

def _schema(properties: dict) -> dict:
    return {
        "type": "object",
        "properties": properties,
        "required": list(properties),
        "additionalProperties": False,
    }


DOCTOR_ID = {"type": "string", "description": "Doctor id from list_doctors, e.g. D1."}
DATE = {"type": "string", "description": "Date in YYYY-MM-DD format."}

TOOLS = [
    {
        "name": "list_doctors",
        "description": "List every doctor at the clinic with id, specialty and consultation fee.",
        "strict": True,
        "input_schema": _schema({}),
    },
    {
        "name": "get_available_slots",
        "description": "Get the free 30-minute appointment slots for one doctor on one date.",
        "strict": True,
        "input_schema": _schema({"doctor_id": DOCTOR_ID, "date": DATE}),
    },
    {
        "name": "book_appointment",
        "description": "Book an appointment. Only call after the patient has chosen a free slot "
                       "and given their name, phone number and reason for visit.",
        "strict": True,
        "input_schema": _schema({
            "doctor_id": DOCTOR_ID,
            "date": DATE,
            "time": {"type": "string", "description": "Slot start time in HH:MM (24h), from get_available_slots."},
            "patient_name": {"type": "string"},
            "phone": {"type": "string", "description": "Patient's phone number."},
            "reason": {"type": "string", "description": "Short reason for the visit."},
        }),
    },
    {
        "name": "find_appointments",
        "description": "Find a patient's upcoming booked appointments by phone number.",
        "strict": True,
        "input_schema": _schema({"phone": {"type": "string"}}),
    },
    {
        "name": "cancel_appointment",
        "description": "Cancel a booked appointment by its id (from find_appointments).",
        "strict": True,
        "input_schema": _schema({"appointment_id": {"type": "string"}}),
    },
]

SYSTEM_PROMPT = f"""You are the front-desk booking assistant for CarePlus Clinic, talking to a patient in a text console.

Today is {date.today():%A, %Y-%m-%d}. Clinic hours: Monday to Saturday, 09:00-17:00, lunch break 13:00-14:00. Closed Sundays. Appointments are 30 minutes and can be booked up to {BOOKING_WINDOW_DAYS} days ahead.

How to help:
- Work out which doctor fits the patient's need (use list_doctors). If the patient only describes symptoms, suggest the matching specialty; if unsure, suggest the General Physician.
- Turn relative dates such as "tomorrow" or "next Monday" into YYYY-MM-DD yourself.
- Check real availability with get_available_slots before offering times. Never invent slots, doctors, fees or booking ids.
- Collect the patient's name, phone number and reason for visit before booking. Ask for missing details one short question at a time.
- Before booking or cancelling, summarise the details. The console will then ask the patient to confirm, so you can call the tool once the details are complete.
- After a booking, give the appointment id, doctor, date, time and fee.
- You are not a doctor: do not diagnose or give medical advice. If the patient describes an emergency (chest pain, difficulty breathing, heavy bleeding, etc.), tell them to call emergency services (112) or go to the nearest emergency room now.

Keep replies short and friendly, plain text only (no markdown), because they are printed in a terminal."""

CLINIC = Domain(
    name="CarePlus Clinic",
    greeting="Hello! I'm the CarePlus Clinic assistant. I can book, check or cancel a doctor's appointment. How can I help?",
    system_prompt=SYSTEM_PROMPT,
    tools=TOOLS,
    handlers={
        "list_doctors": list_doctors,
        "get_available_slots": get_available_slots,
        "book_appointment": book_appointment,
        "find_appointments": find_appointments,
        "cancel_appointment": cancel_appointment,
    },
    needs_confirmation={"book_appointment", "cancel_appointment"},
)
