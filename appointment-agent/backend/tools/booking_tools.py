"""Agent tools. The LLM can only read/modify data through these validated functions.

Every tool returns a structured `ToolResult` dict: {"ok": bool, "data": ..., "error": {...}}.
"""
from __future__ import annotations

import logging
import time
from datetime import date
from typing import Callable, Literal, Optional

from langchain_core.tools import StructuredTool
from pydantic import BaseModel, Field, ValidationError

from config.business_profiles import SUPPORTED_BUSINESSES, load_profile
from config.settings import get_settings
from models.schemas import BookingDetails, CustomerDetails, RescheduleDetails, ToolResult
from services import availability_service, booking_service, catalog_service, customer_service
from services.availability_service import SchedulingAPIError
from services.booking_service import BookingError
from services.time_utils import hhmm_to_minutes, normalize_date, normalize_time, pretty_date, pretty_time
from tools.context import current_tool_context

log = logging.getLogger(__name__)

TIME_OF_DAY = {"morning": (0, 12 * 60), "afternoon": (12 * 60, 17 * 60), "evening": (17 * 60, 24 * 60)}


def _tz(business_type: str) -> str:
    return load_profile(business_type).get("timezone") or get_settings().app_timezone


def _with_retry(fn: Callable, *, retries: Optional[int] = None, base_delay: float = 0.3):
    """Retry transient scheduling-API failures with exponential backoff."""
    retries = get_settings().tool_max_retries if retries is None else retries
    attempt = 0
    while True:
        try:
            return fn(), attempt
        except SchedulingAPIError as exc:
            attempt += 1
            log.warning("scheduling api failure", extra={"attempt": attempt, "error": str(exc)})
            if attempt > retries:
                raise
            time.sleep(base_delay * (2 ** (attempt - 1)))


def _booking_error(exc: BookingError) -> dict:
    return ToolResult.failure(exc.code, exc.message, retryable=exc.code in ("SLOT_CONFLICT",), **exc.details).model_dump()


# ------------------------------------------------------------------ schemas
class BusinessArg(BaseModel):
    business_type: Literal["clinic", "florist"] = Field(..., description="'clinic' or 'florist'")


class SpecialtyArg(BaseModel):
    specialty: Optional[str] = Field(None, description="Medical specialty e.g. 'Cardiologist', 'Dermatologist'. Omit for all doctors.")


class FloristServiceArg(BaseModel):
    service_type: Optional[str] = Field(None, description="e.g. 'wedding', 'bouquet', 'event', 'arrangement'. Omit for all.")


class AvailabilityArgs(BaseModel):
    business_type: Literal["clinic", "florist"]
    service_id: str = Field(..., description="Service id from get_services, e.g. 'svc-cardiology'")
    date: str = Field(..., description="Date as YYYY-MM-DD (business local time). Resolve relative dates first.")
    provider_id: Optional[str] = Field(None, description="Restrict to one doctor/florist id")
    preferred_time: Optional[str] = Field(None, description="Specific time the user asked for, HH:MM 24h")
    time_of_day: Optional[Literal["morning", "afternoon", "evening"]] = Field(None, description="Coarse preference")


class ContactArg(BaseModel):
    contact_number: str = Field(..., description="Customer phone number")


class RegisterArgs(BaseModel):
    customer_details: CustomerDetails


class BookArgs(BaseModel):
    booking_details: BookingDetails


class BookingIdArg(BaseModel):
    booking_id: str = Field(..., description="Booking reference, e.g. 'BK-7F3K2A'")


class ModifyArgs(BaseModel):
    booking_id: str
    new_details: RescheduleDetails


class ConfirmArgs(BaseModel):
    action: Literal["book", "reschedule", "cancel"]
    booking_details: Optional[BookingDetails] = Field(None, description="Required for action='book'")
    booking_id: Optional[str] = Field(None, description="Required for 'reschedule' and 'cancel'")
    new_details: Optional[RescheduleDetails] = Field(None, description="Required for 'reschedule'")


# -------------------------------------------------------------- functions
def get_business_context(business_type: str) -> dict:
    try:
        ctx = catalog_service.business_context(business_type)
    except ValueError as exc:
        return ToolResult.failure("INVALID_BUSINESS", str(exc), supported=list(SUPPORTED_BUSINESSES)).model_dump()
    from services.time_utils import now_local
    now = now_local(ctx["timezone"])
    ctx["current_local_datetime"] = now.strftime("%A %Y-%m-%d %H:%M %Z")
    return ToolResult.success(ctx).model_dump()


def get_services(business_type: str) -> dict:
    try:
        load_profile(business_type)
    except ValueError as exc:
        return ToolResult.failure("INVALID_BUSINESS", str(exc)).model_dump()
    services = catalog_service.list_services(business_type)
    return ToolResult.success({"business_type": business_type, "services": services}).model_dump()


def get_doctors(specialty: Optional[str] = None) -> dict:
    doctors = catalog_service.doctors_by_specialty(specialty)
    if not doctors:
        return ToolResult.failure("NO_MATCH", f"No doctors found for specialty '{specialty}'.",
                                  available_specialties=sorted({d['specialty'] for d in catalog_service.doctors_by_specialty(None)})).model_dump()
    return ToolResult.success({"specialty": specialty, "doctors": doctors}).model_dump()


def get_florist_services(service_type: Optional[str] = None) -> dict:
    services = catalog_service.find_services("florist", service_type)
    if not services:
        return ToolResult.failure("NO_MATCH", f"No florist services match '{service_type}'.",
                                  available=[s["name"] for s in catalog_service.list_services("florist")]).model_dump()
    for s in services:
        s["florists"] = [{"id": p["id"], "name": p["name"], "specialty": p["specialty"]}
                         for p in catalog_service.providers_for_service(s["id"])]
    return ToolResult.success({"service_type": service_type, "services": services}).model_dump()


def get_availability(business_type: str, service_id: str, date: str, provider_id: Optional[str] = None,
                     preferred_time: Optional[str] = None, time_of_day: Optional[str] = None) -> dict:
    tz = _tz(business_type)
    try:
        day_iso = normalize_date(date, tz)
        pref = normalize_time(preferred_time) if preferred_time else None
    except ValueError as exc:
        return ToolResult.failure("INVALID_INPUT", str(exc)).model_dump()
    from datetime import date as _date
    day = _date.fromisoformat(day_iso)
    ctx = current_tool_context.get()
    try:
        result, retries = _with_retry(lambda: availability_service.check_availability(
            business_type, service_id, day, tz, provider_id, ctx.session_id))
    except SchedulingAPIError as exc:
        return ToolResult.failure("SCHEDULING_API_UNAVAILABLE",
                                  f"The scheduling service failed after retries: {exc}", retryable=True).model_dump()
    except ValueError as exc:
        return ToolResult.failure("INVALID_INPUT", str(exc)).model_dump()

    providers = result["providers"]
    if time_of_day in TIME_OF_DAY:
        lo, hi = TIME_OF_DAY[time_of_day]
        for p in providers:
            p["slots_in_preferred_period"] = [s for s in p["slots"] if lo <= hhmm_to_minutes(s) < hi]
    data = {
        "business_type": business_type, "date": day_iso, "date_display": pretty_date(day_iso), "timezone": tz,
        "service": {k: result["service"][k] for k in ("id", "name", "duration_minutes", "price")},
        "providers": providers, "retries_used": retries,
        "any_slots": any(p["slots"] for p in providers),
    }
    if pref:
        holders = [p["provider_id"] for p in providers if pref in p["slots"]]
        data["requested_time"] = pref
        data["requested_time_available"] = bool(holders)
        data["providers_with_requested_time"] = holders
        if not holders:
            all_slots = sorted({s for p in providers for s in p["slots"]})
            data["nearest_alternatives"] = [pretty_time(s) for s in availability_service.nearest_slots(pref, all_slots)]
    if time_of_day and not any(p.get("slots_in_preferred_period") for p in providers):
        data["no_slots_in_preferred_period"] = True
    if not data["any_slots"] or (pref and not data["requested_time_available"]) or data.get("no_slots_in_preferred_period"):
        data["other_days"] = availability_service.next_available(service_id, day, tz, provider_id)
    return ToolResult.success(data).model_dump()


def get_customer_details(contact_number: str) -> dict:
    try:
        customer = customer_service.find_by_phone(contact_number)
    except ValueError as exc:
        return ToolResult.failure("INVALID_INPUT", str(exc)).model_dump()
    if not customer:
        return ToolResult.success({"found": False, "contact_number": contact_number,
                                   "hint": "New customer: collect full name, then call register_customer."}).model_dump()
    return ToolResult.success({"found": True, "customer": customer}).model_dump()


def register_customer(customer_details: CustomerDetails | dict) -> dict:
    try:
        details = customer_details if isinstance(customer_details, CustomerDetails) else CustomerDetails(**customer_details)
    except ValidationError as exc:
        return ToolResult.failure("INVALID_INPUT", "; ".join(e["msg"] for e in exc.errors())).model_dump()
    customer, created = customer_service.register(details)
    return ToolResult.success({"created": created, "customer": customer}).model_dump()


def _as_model(model, value):
    return value if isinstance(value, model) else model(**value)


def book_appointment(booking_details: BookingDetails | dict) -> dict:
    try:
        details = _as_model(BookingDetails, booking_details)
        booking = booking_service.create_booking(details, current_tool_context.get().session_id)
    except ValidationError as exc:
        return ToolResult.failure("INVALID_INPUT", "; ".join(e["msg"] for e in exc.errors())).model_dump()
    except BookingError as exc:
        return _booking_error(exc)
    return ToolResult.success({"booking": booking, "message": f"Booking {booking['id']} confirmed."}).model_dump()


def get_booking_details(booking_id: str) -> dict:
    booking = booking_service.get_booking(booking_id)
    if not booking:
        return ToolResult.failure("NOT_FOUND", f"No booking found with reference '{booking_id}'.").model_dump()
    return ToolResult.success({"booking": booking}).model_dump()


def modify_appointment(booking_id: str, new_details: RescheduleDetails | dict) -> dict:
    try:
        result = booking_service.reschedule_booking(booking_id, _as_model(RescheduleDetails, new_details))
    except ValidationError as exc:
        return ToolResult.failure("INVALID_INPUT", "; ".join(e["msg"] for e in exc.errors())).model_dump()
    except BookingError as exc:
        return _booking_error(exc)
    return ToolResult.success(result).model_dump()


def cancel_appointment(booking_id: str) -> dict:
    try:
        booking = booking_service.cancel_booking(booking_id)
    except BookingError as exc:
        return _booking_error(exc)
    return ToolResult.success({"booking": booking}).model_dump()


def request_user_confirmation(action: str, booking_details: Optional[BookingDetails | dict] = None,
                              booking_id: Optional[str] = None, new_details: Optional[RescheduleDetails | dict] = None) -> dict:
    """Validate a write action and produce the summary the user must explicitly confirm."""
    try:
        if action == "book":
            if not booking_details:
                return ToolResult.failure("INVALID_INPUT", "booking_details is required for action='book'.").model_dump()
            summary = booking_service.validate_new_booking(_as_model(BookingDetails, booking_details))
        elif action == "reschedule":
            if not (booking_id and new_details):
                return ToolResult.failure("INVALID_INPUT", "booking_id and new_details are required.").model_dump()
            summary = booking_service.validate_reschedule(booking_id, _as_model(RescheduleDetails, new_details))
        elif action == "cancel":
            if not booking_id:
                return ToolResult.failure("INVALID_INPUT", "booking_id is required.").model_dump()
            b = booking_service.get_booking(booking_id)
            if not b:
                return ToolResult.failure("NOT_FOUND", f"No booking found with reference '{booking_id}'.").model_dump()
            if b["status"] != "confirmed":
                return ToolResult.failure("INVALID_STATE", f"Booking {b['id']} is {b['status']}.").model_dump()
            summary = {"booking_id": b["id"], "service_name": b["service_name"], "provider_name": b["provider_name"],
                       "when": f"{b['date_display']} at {b['time_display']}", "customer_name": b["customer_name"]}
        else:
            return ToolResult.failure("INVALID_INPUT", f"Unknown action '{action}'.").model_dump()
    except ValidationError as exc:
        return ToolResult.failure("INVALID_INPUT", "; ".join(e["msg"] for e in exc.errors())).model_dump()
    except BookingError as exc:
        return _booking_error(exc)
    return ToolResult.success({"action": action, "summary": summary, "status": "awaiting_user_confirmation",
                               "instruction": "Show this summary and ask the user to explicitly confirm."}).model_dump()


# ------------------------------------------------------------ registry
def _tool(fn, schema, description) -> StructuredTool:
    return StructuredTool.from_function(func=fn, name=fn.__name__, description=description, args_schema=schema)


ALL_TOOLS: list[StructuredTool] = [
    _tool(get_business_context, BusinessArg, "Get configuration for a business domain: labels, opening hours, consultation types, required customer fields, policies, FAQ and the current local date/time. Call when the conversation starts or the user switches between clinic and florist."),
    _tool(get_services, BusinessArg, "List the services/specialties offered by a business, with ids, durations, prices and providers."),
    _tool(get_doctors, SpecialtyArg, "Find clinic doctors, optionally filtered by specialty."),
    _tool(get_florist_services, FloristServiceArg, "Find florist services (wedding, event, arrangement, bouquet) with the florists who offer them."),
    _tool(get_availability, AvailabilityArgs, "Get free appointment slots for a service on a date (per provider). Never assume availability — always call this before offering or booking a time. Reports whether a preferred time is free, nearest alternatives and other days with availability."),
    _tool(get_customer_details, ContactArg, "Look up an existing customer by phone number, including their bookings."),
    _tool(register_customer, RegisterArgs, "Register a new customer (name, contact_number, optional email). Only after get_customer_details returned found=false."),
    _tool(request_user_confirmation, ConfirmArgs, "Validate a book/reschedule/cancel action (including slot availability) and get the summary to show the user. REQUIRED before book_appointment, modify_appointment or cancel_appointment; then wait for the user's explicit 'yes' in their next message."),
    _tool(book_appointment, BookArgs, "Create the booking. Only after request_user_confirmation(action='book') was shown and the user explicitly confirmed in their latest message. Args must match the confirmed summary."),
    _tool(get_booking_details, BookingIdArg, "Retrieve a booking by reference (status, date, time, provider, customer)."),
    _tool(modify_appointment, ModifyArgs, "Reschedule a booking to a new date/time (optionally new provider). Only after request_user_confirmation(action='reschedule') and explicit user confirmation."),
    _tool(cancel_appointment, BookingIdArg, "Cancel a booking. Only after request_user_confirmation(action='cancel') and explicit user confirmation."),
]
TOOLS_BY_NAME = {t.name: t for t in ALL_TOOLS}
COMMIT_TOOLS = {"book_appointment": "book", "modify_appointment": "reschedule", "cancel_appointment": "cancel"}
