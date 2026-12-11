"""The tools the AI may call. Each tool = name + description + input schema + handler.

Handlers turn the model's JSON arguments into typed values, call a service, and turn the
result back into JSON. Business rules stay in the services.
"""

from dataclasses import dataclass
from datetime import date, datetime
from typing import Any, Callable

from ..container import Container
from ..exceptions import AppointmentError, ValidationError
from ..models import DATETIME_FORMAT


@dataclass(frozen=True)
class Tool:
    name: str
    description: str
    parameters: dict  # JSON schema of the arguments
    handler: Callable[[dict], Any]


@dataclass(frozen=True)
class ToolResult:
    payload: dict   # {"result": ...} or {"error": "..."}
    is_error: bool


# --- Argument parsing ---------------------------------------------------------

def _parse_date(value: str) -> date:
    try:
        return date.fromisoformat(value)
    except (TypeError, ValueError):
        raise ValidationError(f"Invalid date '{value}'. Use the format YYYY-MM-DD.")


def _parse_datetime(value: str) -> datetime:
    try:
        return datetime.strptime(value, DATETIME_FORMAT)
    except (TypeError, ValueError):
        raise ValidationError(f"Invalid date/time '{value}'. Use the format YYYY-MM-DDTHH:MM.")


def _schema(properties: dict, required: list[str] | None = None) -> dict:
    return {"type": "object", "properties": properties, "required": required or []}


_EMAIL = {"type": "string", "description": "Patient's email address; identifies their bookings."}
_APPOINTMENT_ID = {"type": "integer", "description": "Appointment id, e.g. from list_appointments."}
_START_AT = {"type": "string", "description": "Slot start in local time, format YYYY-MM-DDTHH:MM."}


# --- Registry -------------------------------------------------------------------

class ToolRegistry:
    def __init__(self, tools: list[Tool]):
        self._tools = {t.name: t for t in tools}

    @property
    def tools(self) -> list[Tool]:
        return list(self._tools.values())

    def run(self, name: str, args: dict) -> ToolResult:
        tool = self._tools.get(name)
        if tool is None:
            return ToolResult({"error": f"Unknown tool {name}"}, True)
        try:
            return ToolResult({"result": tool.handler(args)}, False)
        except AppointmentError as e:
            return ToolResult({"error": str(e)}, True)
        except (KeyError, TypeError) as e:
            return ToolResult({"error": f"Bad or missing argument: {e}"}, True)


def build_tools(app: Container) -> ToolRegistry:
    doctors, appointments, reminders = app.doctors, app.appointments, app.reminders

    def send_reminder(a: dict) -> dict:
        appt = reminders.send(int(a["appointment_id"]), a["patient_email"])
        return {"sent_to": appt.patient_email, "appointment": appt.to_dict()}

    return ToolRegistry([
        Tool(
            "list_specializations",
            "List every medical specialization that has doctors available.",
            _schema({}),
            lambda a: doctors.specializations(),
        ),
        Tool(
            "find_doctors",
            "Search doctors by specialization and/or name. Returns id, hospital, fee and weekly "
            "working hours. Leave both empty to list all doctors.",
            _schema({
                "specialization": {"type": "string", "description": "e.g. Cardiologist, Dermatologist"},
                "name": {"type": "string", "description": "Part of the doctor's name"},
            }),
            lambda a: [d.to_dict() for d in doctors.find(a.get("specialization"), a.get("name"))],
        ),
        Tool(
            "get_available_slots",
            "Free appointment start times (HH:MM) for one doctor on one date. An empty list means "
            "the doctor is off or fully booked that day.",
            _schema({"doctor_id": {"type": "integer"},
                     "date": {"type": "string", "description": "YYYY-MM-DD"}},
                    ["doctor_id", "date"]),
            lambda a: [s.strftime("%H:%M")
                       for s in doctors.available_slots(int(a["doctor_id"]), _parse_date(a["date"]))],
        ),
        Tool(
            "book_appointment",
            "Book a slot. Only call after the patient has confirmed doctor, date, time, name and email.",
            _schema({
                "doctor_id": {"type": "integer"},
                "start_at": _START_AT,
                "patient_name": {"type": "string"},
                "patient_email": _EMAIL,
                "patient_phone": {"type": "string"},
                "reason": {"type": "string", "description": "Short reason for the visit"},
            }, ["doctor_id", "start_at", "patient_name", "patient_email"]),
            lambda a: appointments.book(
                int(a["doctor_id"]), _parse_datetime(a["start_at"]), a["patient_name"],
                a["patient_email"], a.get("patient_phone"), a.get("reason"),
            ).to_dict(),
        ),
        Tool(
            "list_appointments",
            "List a patient's appointments (upcoming only unless include_past is true).",
            _schema({"patient_email": _EMAIL, "include_past": {"type": "boolean"}}, ["patient_email"]),
            lambda a: [x.to_dict() for x in
                       appointments.list_for_patient(a["patient_email"], bool(a.get("include_past")))],
        ),
        Tool(
            "reschedule_appointment",
            "Move an existing appointment to a new free slot with the same doctor. Only call after "
            "the patient confirms the new time.",
            _schema({"appointment_id": _APPOINTMENT_ID, "patient_email": _EMAIL, "new_start_at": _START_AT},
                    ["appointment_id", "patient_email", "new_start_at"]),
            lambda a: appointments.reschedule(
                int(a["appointment_id"]), a["patient_email"], _parse_datetime(a["new_start_at"]),
            ).to_dict(),
        ),
        Tool(
            "cancel_appointment",
            "Cancel an appointment. Only call after the patient confirms the cancellation.",
            _schema({"appointment_id": _APPOINTMENT_ID, "patient_email": _EMAIL},
                    ["appointment_id", "patient_email"]),
            lambda a: appointments.cancel(int(a["appointment_id"]), a["patient_email"]).to_dict(),
        ),
        Tool(
            "send_reminder",
            "Send the patient a reminder email for one of their appointments now.",
            _schema({"appointment_id": _APPOINTMENT_ID, "patient_email": _EMAIL},
                    ["appointment_id", "patient_email"]),
            send_reminder,
        ),
    ])
