"""Clinic department MCP server: the agent's access to real clinic data.

Tools: clinic info, departments, doctors, free slots, book / look up / cancel
appointments. Reference data is in data/clinic.json; bookings are saved to
data/appointments.json so they persist between runs.

Run standalone (stdio):  python servers/clinic_server.py
"""

from __future__ import annotations

import json
import uuid
from datetime import date, datetime, timedelta
from pathlib import Path

from mcp.server.mcpserver import MCPServer
from mcp.server.mcpserver.exceptions import ToolError

DATA_DIR = Path(__file__).parent / "data"
CLINIC = json.loads((DATA_DIR / "clinic.json").read_text())
BOOKINGS_FILE = DATA_DIR / "appointments.json"

DEPARTMENTS = {d["id"]: d for d in CLINIC["departments"]}
DOCTORS = {d["id"]: d for d in CLINIC["doctors"]}
SLOT = timedelta(minutes=CLINIC["slot_minutes"])

mcp = MCPServer("clinic", instructions="Clinic department data and appointment booking.")


# ---------- storage helpers ----------

def _load_bookings() -> list[dict]:
    return json.loads(BOOKINGS_FILE.read_text()) if BOOKINGS_FILE.exists() else []


def _save_bookings(bookings: list[dict]) -> None:
    BOOKINGS_FILE.write_text(json.dumps(bookings, indent=2))


def _parse_date(value: str) -> date:
    try:
        return datetime.strptime(value, "%Y-%m-%d").date()
    except ValueError:
        raise ToolError(f"Invalid date '{value}'. Use YYYY-MM-DD.")


def _find_department(dept: str) -> dict:
    key = dept.strip().upper()
    if key in DEPARTMENTS:
        return DEPARTMENTS[key]
    for d in DEPARTMENTS.values():
        if dept.strip().lower() in d["name"].lower():
            return d
    raise ToolError(f"Unknown department '{dept}'. Valid: {', '.join(DEPARTMENTS)}")


def _free_slots(doctor: dict, day: date) -> list[str]:
    if day.strftime("%a") not in doctor["days"]:
        return []
    taken = {b["time"] for b in _load_bookings()
             if b["doctor_id"] == doctor["id"] and b["date"] == day.isoformat()
             and b["status"] == "booked"}
    start = datetime.combine(day, datetime.strptime(doctor["start"], "%H:%M").time())
    end = datetime.combine(day, datetime.strptime(doctor["end"], "%H:%M").time())
    now = datetime.now()
    slots = []
    while start + SLOT <= end:
        t = start.strftime("%H:%M")
        if t not in taken and start > now:
            slots.append(t)
        start += SLOT
    return slots


# ---------- tools ----------

@mcp.tool()
def get_today() -> str:
    """Return today's date and weekday. Use it to resolve words like 'tomorrow' or 'next Monday'."""
    today = date.today()
    return f"{today.isoformat()} ({today.strftime('%A')})"


@mcp.tool()
def get_clinic_info() -> dict:
    """Clinic name, address, phone number and opening hours."""
    return CLINIC["clinic"]


@mcp.tool()
def list_departments() -> list[dict]:
    """List all clinic departments with what they treat and their consultation fee (INR)."""
    return CLINIC["departments"]


@mcp.tool()
def list_doctors(department: str | None = None) -> list[dict]:
    """List doctors with their working days and hours.

    Args:
        department: Optional department id (e.g. 'DEN') or name (e.g. 'Dental') to filter by.
    """
    doctors = CLINIC["doctors"]
    if department:
        dept_id = _find_department(department)["id"]
        doctors = [d for d in doctors if d["department"] == dept_id]
    return [{**d, "department_name": DEPARTMENTS[d["department"]]["name"]} for d in doctors]


@mcp.tool()
def get_available_slots(date: str, department: str | None = None,
                        doctor_id: str | None = None) -> dict:
    """Free 30-minute appointment slots on a date, for a doctor or a whole department.

    Args:
        date: Date in YYYY-MM-DD format.
        department: Department id or name (used if doctor_id is not given).
        doctor_id: Specific doctor id, e.g. 'D201'.
    """
    day = _parse_date(date)
    if day < datetime.now().date():
        raise ToolError("That date is in the past.")
    if doctor_id:
        if doctor_id not in DOCTORS:
            raise ToolError(f"Unknown doctor id '{doctor_id}'.")
        doctors = [DOCTORS[doctor_id]]
    elif department:
        dept_id = _find_department(department)["id"]
        doctors = [d for d in DOCTORS.values() if d["department"] == dept_id]
    else:
        raise ToolError("Give either department or doctor_id.")

    return {
        "date": day.isoformat(),
        "weekday": day.strftime("%A"),
        "doctors": [{"doctor_id": d["id"], "doctor_name": d["name"],
                     "free_slots": _free_slots(d, day)} for d in doctors],
    }


@mcp.tool()
def book_appointment(patient_name: str, patient_phone: str, doctor_id: str,
                     date: str, time: str, reason: str) -> dict:
    """Book an appointment. Only call after the patient has confirmed all details.

    Args:
        patient_name: Patient's full name.
        patient_phone: Patient's contact phone number (10 digits).
        doctor_id: Doctor id, e.g. 'D101'.
        date: Appointment date, YYYY-MM-DD.
        time: Slot start time, HH:MM (24h), must be one of the free slots.
        reason: Short reason for the visit.
    """
    digits = "".join(ch for ch in patient_phone if ch.isdigit())
    if len(digits) < 10:
        raise ToolError("Phone number must have at least 10 digits.")
    if doctor_id not in DOCTORS:
        raise ToolError(f"Unknown doctor id '{doctor_id}'.")
    doctor = DOCTORS[doctor_id]
    day = _parse_date(date)
    if time not in _free_slots(doctor, day):
        raise ToolError(f"{time} on {date} is not available for {doctor['name']}. "
                         "Check get_available_slots again.")

    booking = {
        "appointment_id": "APT-" + uuid.uuid4().hex[:6].upper(),
        "patient_name": patient_name.strip(),
        "patient_phone": digits,
        "doctor_id": doctor_id,
        "doctor_name": doctor["name"],
        "department": DEPARTMENTS[doctor["department"]]["name"],
        "date": day.isoformat(),
        "time": time,
        "reason": reason.strip(),
        "fee": DEPARTMENTS[doctor["department"]]["consultation_fee"],
        "status": "booked",
        "created_at": datetime.now().isoformat(timespec="seconds"),
    }
    bookings = _load_bookings()
    bookings.append(booking)
    _save_bookings(bookings)
    return booking


@mcp.tool()
def find_appointments(appointment_id: str | None = None, patient_phone: str | None = None) -> list[dict]:
    """Look up appointments by appointment id or by patient phone number.

    Args:
        appointment_id: e.g. 'APT-1A2B3C'.
        patient_phone: Phone number used when booking.
    """
    if not appointment_id and not patient_phone:
        raise ToolError("Give appointment_id or patient_phone.")
    digits = "".join(ch for ch in (patient_phone or "") if ch.isdigit())
    return [b for b in _load_bookings()
            if (appointment_id and b["appointment_id"] == appointment_id.upper())
            or (digits and b["patient_phone"] == digits)]


@mcp.tool()
def cancel_appointment(appointment_id: str) -> dict:
    """Cancel a booked appointment. Only call after the patient has confirmed.

    Args:
        appointment_id: e.g. 'APT-1A2B3C'.
    """
    bookings = _load_bookings()
    for b in bookings:
        if b["appointment_id"] == appointment_id.upper():
            if b["status"] != "booked":
                raise ToolError(f"Appointment is already {b['status']}.")
            b["status"] = "cancelled"
            _save_bookings(bookings)
            return b
    raise ToolError(f"No appointment found with id '{appointment_id}'.")


if __name__ == "__main__":
    mcp.run("stdio")
