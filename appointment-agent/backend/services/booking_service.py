"""Booking lifecycle: create, read, reschedule, cancel. All writes validated here."""
from __future__ import annotations

import logging
import secrets
import sqlite3
import string
from datetime import date
from typing import Optional

from config.business_profiles import load_profile
from config.settings import get_settings
from database.connection import get_connection
from models.schemas import BookingDetails, RescheduleDetails
from services import availability_service, catalog_service, customer_service
from services.time_utils import hhmm_to_minutes, normalize_date, normalize_time, pretty_date, pretty_time

log = logging.getLogger(__name__)


class BookingError(Exception):
    def __init__(self, code: str, message: str, **details):
        super().__init__(message)
        self.code, self.message, self.details = code, message, details


def _new_booking_id() -> str:
    alphabet = string.ascii_uppercase + string.digits
    return "BK-" + "".join(secrets.choice(alphabet) for _ in range(6))


def _tz(business_type: str) -> str:
    return load_profile(business_type).get("timezone") or get_settings().app_timezone


def get_booking(booking_id: str) -> Optional[dict]:
    with get_connection() as conn:
        row = conn.execute(
            """SELECT a.*, s.name AS service_name, s.category, s.duration_minutes, s.price,
                      p.name AS provider_name, p.specialty AS provider_specialty,
                      c.name AS customer_name, c.contact_number, c.email
               FROM appointments a
               JOIN services s ON s.id = a.service_id
               JOIN providers p ON p.id = a.provider_id
               JOIN customers c ON c.id = a.customer_id
               WHERE a.id = ?""",
            ((booking_id or "").strip().upper(),)).fetchone()
    if not row:
        return None
    b = dict(row)
    b["date_display"] = pretty_date(b["appointment_date"])
    b["time_display"] = pretty_time(b["appointment_time"])
    return b


def validate_new_booking(d: BookingDetails) -> dict:
    """Validate everything except the final insert. Returns a summary dict."""
    tz = _tz(d.business_type)
    try:
        day = normalize_date(d.date, tz)
        time = normalize_time(d.time)
    except ValueError as exc:
        raise BookingError("INVALID_INPUT", str(exc)) from exc
    service = catalog_service.get_service(d.service_id)
    if not service or service["business_id"] != d.business_type:
        raise BookingError("INVALID_SERVICE", f"Service '{d.service_id}' is not offered by the {d.business_type}.")
    provider = catalog_service.get_provider(d.provider_id)
    if not provider or not catalog_service.provider_offers(d.provider_id, d.service_id):
        raise BookingError("INVALID_PROVIDER", f"Provider '{d.provider_id}' does not offer {service['name']}.")
    customer = customer_service.get_by_id(d.customer_id)
    if not customer:
        raise BookingError("UNKNOWN_CUSTOMER", "Customer not found. Look up or register the customer first.")
    free = availability_service.compute_free_slots(d.provider_id, service["duration_minutes"], date.fromisoformat(day), tz)
    if time not in free:
        raise BookingError("SLOT_UNAVAILABLE", f"{pretty_time(time)} on {pretty_date(day)} is not available with {provider['name']}.",
                           alternatives=availability_service.nearest_slots(time, free), date=day)
    return {
        "business_type": d.business_type, "service_id": service["id"], "service_name": service["name"],
        "duration_minutes": service["duration_minutes"], "price": service["price"],
        "provider_id": provider["id"], "provider_name": provider["name"],
        "date": day, "time": time, "date_display": pretty_date(day), "time_display": pretty_time(time),
        "timezone": tz, "customer_id": customer["id"], "customer_name": customer["name"],
        "contact_number": customer["contact_number"], "consultation_type": d.consultation_type, "notes": d.notes,
    }


def create_booking(d: BookingDetails, session_id: Optional[str] = None) -> dict:
    summary = validate_new_booking(d)
    start = hhmm_to_minutes(summary["time"])
    for _ in range(3):  # retry only on id collisions
        booking_id = _new_booking_id()
        try:
            with get_connection(write=True) as conn:
                conn.execute(
                    """INSERT INTO appointments(id,business_id,service_id,customer_id,provider_id,appointment_date,
                       appointment_time,start_minute,end_minute,timezone,consultation_type,notes,status,session_id)
                       VALUES (?,?,?,?,?,?,?,?,?,?,?,?, 'confirmed', ?)""",
                    (booking_id, d.business_type, d.service_id, d.customer_id, d.provider_id, summary["date"],
                     summary["time"], start, start + summary["duration_minutes"], summary["timezone"],
                     d.consultation_type, d.notes, session_id))
            log.info("booking created", extra={"booking_id": booking_id, "session_id": session_id})
            return get_booking(booking_id)
        except sqlite3.IntegrityError as exc:
            msg = str(exc)
            if "SLOT_CONFLICT" in msg or "ux_appointments_provider_slot" in msg or "appointments.provider_id" in msg:
                raise BookingError("SLOT_CONFLICT", "That slot was just taken by another booking. Please choose another slot.") from exc
            if "appointments.id" in msg:
                continue
            raise
    raise BookingError("INTERNAL", "Could not allocate a booking reference.")


def validate_reschedule(booking_id: str, new: RescheduleDetails) -> dict:
    current = get_booking(booking_id)
    if not current:
        raise BookingError("NOT_FOUND", f"No booking found with reference {booking_id}.")
    if current["status"] != "confirmed":
        raise BookingError("INVALID_STATE", f"Booking {current['id']} is {current['status']} and cannot be rescheduled.")
    tz = current["timezone"]
    try:
        day, time = normalize_date(new.date, tz), normalize_time(new.time)
    except ValueError as exc:
        raise BookingError("INVALID_INPUT", str(exc)) from exc
    provider_id = new.provider_id or current["provider_id"]
    if not catalog_service.provider_offers(provider_id, current["service_id"]):
        raise BookingError("INVALID_PROVIDER", f"Provider '{provider_id}' does not offer {current['service_name']}.")
    free = availability_service.compute_free_slots(provider_id, current["duration_minutes"], date.fromisoformat(day), tz,
                                                   exclude_booking_id=current["id"])
    if time not in free:
        raise BookingError("SLOT_UNAVAILABLE", f"{pretty_time(time)} on {pretty_date(day)} is not available.",
                           alternatives=availability_service.nearest_slots(time, free), date=day)
    provider = catalog_service.get_provider(provider_id)
    return {"booking_id": current["id"], "service_name": current["service_name"],
            "from": f"{current['date_display']} at {current['time_display']} with {current['provider_name']}",
            "to": f"{pretty_date(day)} at {pretty_time(time)} with {provider['name']}",
            "date": day, "time": time, "provider_id": provider_id, "provider_name": provider["name"],
            "duration_minutes": current["duration_minutes"]}


def reschedule_booking(booking_id: str, new: RescheduleDetails) -> dict:
    plan = validate_reschedule(booking_id, new)
    start = hhmm_to_minutes(plan["time"])
    try:
        with get_connection(write=True) as conn:
            conn.execute(
                """UPDATE appointments SET appointment_date=?, appointment_time=?, start_minute=?, end_minute=?,
                   provider_id=?, updated_at=strftime('%Y-%m-%dT%H:%M:%SZ','now') WHERE id=? AND status='confirmed'""",
                (plan["date"], plan["time"], start, start + plan["duration_minutes"], plan["provider_id"], plan["booking_id"]))
    except sqlite3.IntegrityError as exc:
        raise BookingError("SLOT_CONFLICT", "That slot was just taken. Please choose another slot.") from exc
    log.info("booking rescheduled", extra={"booking_id": plan["booking_id"]})
    return {"previous": plan["from"], "booking": get_booking(plan["booking_id"])}


def cancel_booking(booking_id: str) -> dict:
    current = get_booking(booking_id)
    if not current:
        raise BookingError("NOT_FOUND", f"No booking found with reference {booking_id}.")
    if current["status"] == "cancelled":
        raise BookingError("INVALID_STATE", f"Booking {current['id']} is already cancelled.")
    with get_connection(write=True) as conn:
        conn.execute("UPDATE appointments SET status='cancelled', updated_at=strftime('%Y-%m-%dT%H:%M:%SZ','now') WHERE id=?",
                     (current["id"],))
    log.info("booking cancelled", extra={"booking_id": current["id"]})
    return get_booking(current["id"])


def list_bookings(limit: int = 100) -> list[dict]:
    with get_connection() as conn:
        rows = conn.execute(
            """SELECT a.id, a.business_id, s.name AS service, p.name AS provider, c.name AS customer,
                      a.appointment_date, a.appointment_time, a.status, a.created_at, a.updated_at
               FROM appointments a JOIN services s ON s.id=a.service_id JOIN providers p ON p.id=a.provider_id
               JOIN customers c ON c.id=a.customer_id ORDER BY a.created_at DESC, a.id LIMIT ?""", (limit,)).fetchall()
    return [dict(r) for r in rows]
