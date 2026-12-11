"""Tools the agent can execute.

Each function stands in for an external system: hospital scheduling, patient
management, flower inventory, or order management. Responses are mocked, but
bookings are persisted to data/bookings.json so the agent can look up earlier
bookings in later sessions.

The plain ``_...`` functions hold the logic; the ``@function_tool`` wrappers
are what the agent sees.
"""

from __future__ import annotations

import json
from datetime import datetime
from pathlib import Path
from typing import Any

from agents import function_tool

# Stored inside the project so it survives process restarts.
DATA_FILE = Path(__file__).resolve().parent.parent / "data" / "bookings.json"

CLINICAL_SLOTS = ("10:00", "14:00")


# ----------------------------------------------------------------------
# Persistence
# ----------------------------------------------------------------------
def _load_bookings() -> list[dict[str, Any]]:
    """Read all bookings from disk; a missing or bad file means no bookings."""
    if not DATA_FILE.is_file():
        return []
    try:
        data = json.loads(DATA_FILE.read_text(encoding="utf-8"))
    except (json.JSONDecodeError, OSError):
        return []
    return data if isinstance(data, list) else []


def _save_bookings(bookings: list[dict[str, Any]]) -> None:
    """Write atomically so an interrupted write cannot corrupt the file."""
    DATA_FILE.parent.mkdir(parents=True, exist_ok=True)
    tmp = DATA_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(bookings, indent=2) + "\n", encoding="utf-8")
    tmp.replace(DATA_FILE)


def _next_id(bookings: list[dict[str, Any]], prefix: str) -> str:
    numbers = []
    for booking in bookings:
        booking_id = str(booking.get("booking_id", ""))
        if booking_id.startswith(f"{prefix}-"):
            suffix = booking_id.rsplit("-", 1)[-1]
            if suffix.isdigit():
                numbers.append(int(suffix))
    return f"{prefix}-{max(numbers, default=0) + 1:03d}"


def _now() -> str:
    return datetime.now().isoformat(timespec="seconds")


# ----------------------------------------------------------------------
# Clinical
# ----------------------------------------------------------------------
def _check_clinical_availability(doctor: str, date: str) -> str:
    bookings = _load_bookings()
    booked = {
        booking["time"]
        for booking in bookings
        if booking.get("type") == "clinical"
        and booking.get("doctor") == doctor
        and booking.get("date") == date
    }
    free = [slot for slot in CLINICAL_SLOTS if slot not in booked]

    if not free:
        return f"No slots available for {doctor} on {date}."
    times = ", ".join(_display_time(slot) for slot in free)
    return f"{doctor} has slots available on {date} at {times}."


def _book_clinical_appointment(
    patient: str, doctor: str, date: str, time: str
) -> str:
    slot = _normalise_time(time)
    if slot not in CLINICAL_SLOTS:
        return "Available appointment times are 10:00 AM and 2:00 PM."

    bookings = _load_bookings()
    for booking in bookings:
        if (
            booking.get("type") == "clinical"
            and booking.get("doctor") == doctor
            and booking.get("date") == date
            and booking.get("time") == slot
        ):
            return (
                f"That slot is already booked: {doctor} on {date} "
                f"at {_display_time(slot)}."
            )

    booking_id = _next_id(bookings, "APT")
    bookings.append(
        {
            "booking_id": booking_id,
            "type": "clinical",
            "patient": patient,
            "doctor": doctor,
            "date": date,
            "time": slot,
            "created_at": _now(),
        }
    )
    _save_bookings(bookings)

    return (
        f"Appointment confirmed for {patient} with {doctor} on {date} "
        f"at {_display_time(slot)}. Booking id: {booking_id}."
    )


def _lookup_clinical_bookings(patient: str = "", date: str = "") -> str:
    query = (patient or "").strip().lower()
    matches = [
        booking
        for booking in _load_bookings()
        if booking.get("type") == "clinical"
        and (not query or query in str(booking.get("patient", "")).lower())
        and (not date or booking.get("date") == date)
    ]
    if not matches:
        return "No matching clinical bookings found."
    return json.dumps(matches, indent=2)


# ----------------------------------------------------------------------
# Flower shop
# ----------------------------------------------------------------------
def _check_flower_availability(bouquet: str, quantity: int) -> str:
    return f"{quantity} units of {bouquet} are available."


def _place_flower_order(
    customer: str,
    bouquet: str,
    quantity: int,
    delivery_date: str,
    address: str,
) -> str:
    bookings = _load_bookings()
    booking_id = _next_id(bookings, "ORD")
    bookings.append(
        {
            "booking_id": booking_id,
            "type": "flower",
            "customer": customer,
            "bouquet": bouquet,
            "quantity": quantity,
            "delivery_date": delivery_date,
            "address": address,
            "created_at": _now(),
        }
    )
    _save_bookings(bookings)

    return (
        f"Order placed for {customer}: {quantity} x {bouquet}, "
        f"delivery on {delivery_date} to {address}. Order id: {booking_id}."
    )


def _lookup_flower_orders(customer: str = "", delivery_date: str = "") -> str:
    query = (customer or "").strip().lower()
    matches = [
        booking
        for booking in _load_bookings()
        if booking.get("type") == "flower"
        and (not query or query in str(booking.get("customer", "")).lower())
        and (not delivery_date or booking.get("delivery_date") == delivery_date)
    ]
    if not matches:
        return "No matching flower orders found."
    return json.dumps(matches, indent=2)


# ----------------------------------------------------------------------
# Time helpers
# ----------------------------------------------------------------------
def _normalise_time(value: str) -> str:
    """Turn '10 AM', '10:00 am', etc. into the canonical '10:00'."""
    cleaned = value.strip().upper().replace(".", "").replace(" ", "")
    for fmt in ("%I%p", "%I:%M%p", "%H:%M", "%H"):
        try:
            return datetime.strptime(cleaned, fmt).strftime("%H:%M")
        except ValueError:
            continue
    return cleaned


def _display_time(value: str) -> str:
    try:
        return datetime.strptime(value, "%H:%M").strftime("%I:%M %p").lstrip("0")
    except ValueError:
        return value


# ----------------------------------------------------------------------
# Agent-facing tools
# ----------------------------------------------------------------------
@function_tool
def check_clinical_availability(doctor: str, date: str) -> str:
    """Check available appointment slots for a doctor on a given date.

    Existing bookings are read from disk, so booked slots are excluded.
    """
    return _check_clinical_availability(doctor, date)


@function_tool
def book_clinical_appointment(
    patient: str,
    doctor: str,
    date: str,
    time: str,
) -> str:
    """Book a clinical appointment after the patient has confirmed.

    The booking is saved to data/bookings.json for future sessions.
    """
    return _book_clinical_appointment(patient, doctor, date, time)


@function_tool
def lookup_clinical_bookings(patient: str = "", date: str = "") -> str:
    """Look up existing clinical bookings by patient name and/or date.

    Pass an empty string for a filter you do not want to apply.
    Use this when the patient asks about appointments booked earlier.
    """
    return _lookup_clinical_bookings(patient, date)


@function_tool
def check_flower_availability(bouquet: str, quantity: int) -> str:
    """Check flower inventory for a bouquet and quantity."""
    return _check_flower_availability(bouquet, quantity)


@function_tool
def place_flower_order(
    customer: str,
    bouquet: str,
    quantity: int,
    delivery_date: str,
    address: str,
) -> str:
    """Place a flower delivery order after the customer has confirmed.

    The order is saved to data/bookings.json for future sessions.
    """
    return _place_flower_order(
        customer, bouquet, quantity, delivery_date, address
    )


@function_tool
def lookup_flower_orders(customer: str = "", delivery_date: str = "") -> str:
    """Look up existing flower orders by customer name and/or delivery date.

    Pass an empty string for a filter you do not want to apply.
    Use this when the customer asks about an order placed earlier.
    """
    return _lookup_flower_orders(customer, delivery_date)


# Each environment only receives the tools that make sense for it.
CLINICAL_TOOLS = [
    check_clinical_availability,
    book_clinical_appointment,
    lookup_clinical_bookings,
]
FLOWER_SHOP_TOOLS = [
    check_flower_availability,
    place_flower_order,
    lookup_flower_orders,
]
