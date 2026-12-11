"""LangChain tools the agent can call. Thin wrappers over the repository layer.

Every tool returns a JSON string: some providers (e.g. Groq) reject empty or
non-string tool results, and an explicit "message" helps the model when a
lookup finds nothing.
"""

import json
from datetime import date as Date

from langchain_core.tools import tool
from pydantic import BaseModel, ValidationError

from backend import repository
from backend.schemas import BookingRequest


def _json(data) -> str:
    """Serialise data (Pydantic models allowed anywhere in it) to a JSON string."""
    return json.dumps(data, default=lambda o: o.model_dump(mode="json") if isinstance(o, BaseModel) else str(o))


def _results(items: list, empty_message: str) -> str:
    return _json({"results": items, "count": len(items)} if items else {"results": [], "message": empty_message})


@tool
def find_specialty(symptoms: str) -> str:
    """Map the patient's symptoms or request to the clinic's specialties.

    Returns keyword-based suggestions plus every specialty the clinic offers,
    so you can decide even when no keyword matched.
    """
    return _json(
        {
            "suggestions": [s.model_dump() for s in repository.suggest_specialties(symptoms)],
            "all_specialties": [s.model_dump() for s in repository.list_specialties()],
        }
    )


@tool
def list_doctors(specialty: str) -> str:
    """List doctors for a specialty name, e.g. 'Dermatology'."""
    return _results(
        repository.list_doctors(specialty),
        f"No doctors found for specialty '{specialty}'.",
    )


@tool
def get_available_slots(doctor_id: int, date: str | None = None) -> str:
    """List open appointment slots for a doctor.

    Args:
        doctor_id: id from list_doctors.
        date: optional day in YYYY-MM-DD format; omit to get all upcoming slots.
    """
    try:
        day = Date.fromisoformat(date) if date else None
    except ValueError:
        return _json({"error": f"Invalid date '{date}'. Use YYYY-MM-DD."})
    when = f"on {date}" if date else "in the coming week"
    return _results(
        repository.list_available_slots(doctor_id, day),
        f"No open slots {when} for this doctor. Offer another day or doctor.",
    )


@tool
def book_appointment(
    slot_id: int, patient_name: str, patient_phone: str, reason: str | None = None
) -> str:
    """Book a slot. Call only after the patient confirmed the slot and gave name and phone."""
    try:
        request = BookingRequest(
            slot_id=slot_id,
            patient_name=patient_name,
            patient_phone=patient_phone,
            reason=reason,
        )
        return _json({"status": "booked", "appointment": repository.book_slot(request)})
    except ValidationError as exc:
        return _json({"status": "error", "error": f"Invalid booking details: {exc.errors()}"})
    except repository.SlotUnavailableError as exc:
        return _json({"status": "error", "error": str(exc)})


@tool
def get_my_appointments(patient_phone: str) -> str:
    """List appointments booked with a phone number."""
    return _results(
        repository.list_appointments(patient_phone),
        "No appointments found for this phone number.",
    )


TOOLS = [find_specialty, list_doctors, get_available_slots, book_appointment, get_my_appointments]
