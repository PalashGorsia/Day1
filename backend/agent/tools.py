"""LangChain tools the agent can call. Thin wrappers over the repository layer."""

from datetime import date as Date

from langchain_core.tools import tool
from pydantic import ValidationError

from backend import repository
from backend.schemas import BookingRequest


@tool
def find_specialty(symptoms: str) -> dict:
    """Map the patient's symptoms or request to the clinic's specialties.

    Returns keyword-based suggestions plus every specialty the clinic offers,
    so you can decide even when no keyword matched.
    """
    return {
        "suggestions": [s.model_dump() for s in repository.suggest_specialties(symptoms)],
        "all_specialties": [s.model_dump() for s in repository.list_specialties()],
    }


@tool
def list_doctors(specialty: str) -> list[dict]:
    """List doctors for a specialty name, e.g. 'Dermatology'."""
    return [d.model_dump() for d in repository.list_doctors(specialty)]


@tool
def get_available_slots(doctor_id: int, date: str | None = None) -> list[dict]:
    """List open appointment slots for a doctor.

    Args:
        doctor_id: id from list_doctors.
        date: optional day in YYYY-MM-DD format; omit to get all upcoming slots.
    """
    try:
        day = Date.fromisoformat(date) if date else None
    except ValueError:
        return [{"error": f"Invalid date '{date}'. Use YYYY-MM-DD."}]
    return [s.model_dump(mode="json") for s in repository.list_available_slots(doctor_id, day)]


@tool
def book_appointment(
    slot_id: int, patient_name: str, patient_phone: str, reason: str | None = None
) -> dict:
    """Book a slot. Call only after the patient confirmed the slot and gave name and phone."""
    try:
        request = BookingRequest(
            slot_id=slot_id,
            patient_name=patient_name,
            patient_phone=patient_phone,
            reason=reason,
        )
        return {"status": "booked", "appointment": repository.book_slot(request).model_dump(mode="json")}
    except ValidationError as exc:
        return {"status": "error", "error": f"Invalid booking details: {exc.errors()}"}
    except repository.SlotUnavailableError as exc:
        return {"status": "error", "error": str(exc)}


@tool
def get_my_appointments(patient_phone: str) -> list[dict]:
    """List appointments booked with a phone number."""
    return [a.model_dump(mode="json") for a in repository.list_appointments(patient_phone)]


TOOLS = [find_specialty, list_doctors, get_available_slots, book_appointment, get_my_appointments]
