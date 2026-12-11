"""Availability engine.

`MockSchedulingAPI` stands in for an external scheduling provider (clearly a MOCK):
it computes free slots from the provider weekly templates in SQLite minus
confirmed appointments, and can inject transient failures so the agent's
retry / recovery behaviour can be demonstrated.
"""
from __future__ import annotations

import logging
import random
import threading
from datetime import date, timedelta
from typing import Optional

from config.settings import get_settings
from database.connection import get_connection
from services import catalog_service
from services.time_utils import hhmm_to_minutes, minutes_to_hhmm, now_local, pretty_time

log = logging.getLogger(__name__)

MIN_LEAD_MINUTES = 60      # can't book a slot starting within the next hour
BOOKING_HORIZON_DAYS = 90  # how far ahead bookings are accepted


class SchedulingAPIError(Exception):
    """Transient failure from the (mock) external scheduling API."""


class MockSchedulingAPI:
    """MOCK external integration. Replace with a real calendar/scheduling client."""

    def __init__(self) -> None:
        self._forced_failures: dict[str, int] = {}
        self._lock = threading.Lock()

    def force_failures(self, session_id: str, count: int) -> None:
        with self._lock:
            self._forced_failures[session_id] = count

    def _maybe_fail(self, session_id: Optional[str]) -> None:
        with self._lock:
            if session_id and self._forced_failures.get(session_id, 0) > 0:
                self._forced_failures[session_id] -= 1
                raise SchedulingAPIError("Scheduling service timed out (simulated)")
        rate = get_settings().mock_api_failure_rate
        if rate and random.random() < rate:
            raise SchedulingAPIError("Scheduling service unavailable (random simulated failure)")

    def free_slots(self, provider_id: str, service_duration: int, day: date, tz: str,
                   session_id: Optional[str] = None) -> list[str]:
        self._maybe_fail(session_id)
        return compute_free_slots(provider_id, service_duration, day, tz)


scheduling_api = MockSchedulingAPI()


def compute_free_slots(provider_id: str, duration: int, day: date, tz: str,
                       exclude_booking_id: Optional[str] = None) -> list[str]:
    with get_connection() as conn:
        if conn.execute("SELECT 1 FROM availability_exceptions WHERE provider_id=? AND date=?",
                        (provider_id, day.isoformat())).fetchone():
            return []
        windows = conn.execute(
            "SELECT start_time, end_time, slot_minutes FROM availability WHERE provider_id=? AND weekday=? ORDER BY start_time",
            (provider_id, day.weekday())).fetchall()
        busy = conn.execute(
            """SELECT start_minute, end_minute FROM appointments
               WHERE provider_id=? AND appointment_date=? AND status='confirmed' AND id IS NOT ?""",
            (provider_id, day.isoformat(), exclude_booking_id)).fetchall()

    now = now_local(tz)
    earliest = -1
    if day == now.date():
        earliest = now.hour * 60 + now.minute + MIN_LEAD_MINUTES
    elif day < now.date():
        return []

    slots: list[str] = []
    for w in windows:
        start, end, step = hhmm_to_minutes(w["start_time"]), hhmm_to_minutes(w["end_time"]), w["slot_minutes"]
        t = start
        while t + duration <= end:
            if t >= earliest and not any(b["start_minute"] < t + duration and t < b["end_minute"] for b in busy):
                slots.append(minutes_to_hhmm(t))
            t += step
    return slots


def check_availability(business_type: str, service_id: str, day: date, tz: str,
                       provider_id: Optional[str] = None, session_id: Optional[str] = None) -> dict:
    """Returns slots per provider. Raises SchedulingAPIError on (simulated) outage."""
    service = catalog_service.get_service(service_id)
    if not service or service["business_id"] != business_type:
        raise ValueError(f"Unknown service '{service_id}' for {business_type}.")
    providers = catalog_service.providers_for_service(service_id)
    if provider_id:
        providers = [p for p in providers if p["id"] == provider_id]
        if not providers:
            raise ValueError(f"Provider '{provider_id}' does not offer '{service['name']}'.")
    today = now_local(tz).date()
    if day < today:
        raise ValueError("That date is in the past.")
    if day > today + timedelta(days=BOOKING_HORIZON_DAYS):
        raise ValueError(f"Bookings open only {BOOKING_HORIZON_DAYS} days ahead.")

    result = []
    for p in providers:
        slots = scheduling_api.free_slots(p["id"], service["duration_minutes"], day, tz, session_id)
        result.append({
            "provider_id": p["id"], "provider_name": p["name"], "specialty": p["specialty"],
            "slots": slots, "slots_display": [pretty_time(s) for s in slots],
        })
    return {"service": service, "providers": result}


def next_available(service_id: str, start: date, tz: str, provider_id: Optional[str] = None,
                   days: int = 14, limit: int = 3) -> list[dict]:
    """Suggest the next dates that have free slots (alternatives for an unavailable request)."""
    service = catalog_service.get_service(service_id)
    providers = catalog_service.providers_for_service(service_id)
    if provider_id:
        providers = [p for p in providers if p["id"] == provider_id] or providers
    found = []
    for i in range(1, days + 1):
        d = start + timedelta(days=i)
        for p in providers:
            slots = compute_free_slots(p["id"], service["duration_minutes"], d, tz)
            if slots:
                found.append({"date": d.isoformat(), "weekday": d.strftime("%A"), "provider_id": p["id"],
                              "provider_name": p["name"], "first_slots": slots[:4]})
        if len({f["date"] for f in found}) >= limit:
            break
    return found


def nearest_slots(requested: str, slots: list[str], n: int = 3) -> list[str]:
    target = hhmm_to_minutes(requested)
    return sorted(slots, key=lambda s: abs(hhmm_to_minutes(s) - target))[:n]
