"""Playbook loader, slot normalization, validation checks, and verification loop."""

from __future__ import annotations

import json
import re
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any

from app.database import BookingDatabase, DEFAULT_TIME_SLOTS

PLAYBOOKS_DIR = Path(__file__).resolve().parent.parent / "playbooks"


def load_playbook(domain: str) -> dict[str, Any]:
    """Load the JSON playbook definition for 'clinic' or 'florist'."""
    path = PLAYBOOKS_DIR / f"{domain}.json"
    if not path.exists():
        raise FileNotFoundError(f"Playbook not found for domain '{domain}': {path}")
    return json.loads(path.read_text(encoding="utf-8"))


def load_all_playbooks() -> dict[str, dict[str, Any]]:
    return {
        "clinic": load_playbook("clinic"),
        "florist": load_playbook("florist"),
    }


def normalize_date(raw: str | None) -> tuple[str | None, str | None]:
    """Parse natural or ISO date strings into YYYY-MM-DD. Returns (iso_date, error)."""
    if not raw or not str(raw).strip():
        return None, None
    text = str(raw).strip().lower()
    today = date.today()
    if text in {"today", "aaj"}:
        return today.isoformat(), None
    if text in {"tomorrow", "tmrw", "kal"}:
        return (today + timedelta(days=1)).isoformat(), None
    if text in {"day after tomorrow", "overmorrow"}:
        return (today + timedelta(days=2)).isoformat(), None

    weekdays = {
        "monday": 0, "tuesday": 1, "wednesday": 2, "thursday": 3,
        "friday": 4, "saturday": 5, "sunday": 6,
    }
    for name, target_wd in weekdays.items():
        if name in text:
            delta = (target_wd - today.weekday()) % 7
            if delta == 0:
                delta = 7
            return (today + timedelta(days=delta)).isoformat(), None

    for fmt in ("%Y-%m-%d", "%d/%m/%Y", "%d-%m-%Y", "%m/%d/%Y"):
        try:
            parsed = datetime.strptime(text, fmt).date()
            return parsed.isoformat(), None
        except ValueError:
            continue

    # e.g. "Dec 12" or "12 Dec" or "December 12, 2026"
    for fmt in ("%b %d", "%d %b", "%B %d", "%d %B", "%b %d, %Y", "%B %d, %Y"):
        try:
            parsed = datetime.strptime(text.title(), fmt).date()
            if parsed.year == 1900:
                parsed = parsed.replace(year=today.year)
                if parsed < today:
                    parsed = parsed.replace(year=today.year + 1)
            return parsed.isoformat(), None
        except ValueError:
            continue

    return None, f"Could not understand date '{raw}'. Please use YYYY-MM-DD, 'today', or 'tomorrow'."


def normalize_time(raw: str | None) -> tuple[str | None, str | None]:
    """Parse time strings (e.g. '10:30 AM', '2 pm', '14:30') into HH:MM 24h format."""
    if not raw or not str(raw).strip():
        return None, None
    text = str(raw).strip().lower()
    match = re.match(r"^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$", text)
    if not match:
        return None, f"Invalid time format '{raw}'. Available slots: {', '.join(DEFAULT_TIME_SLOTS)}."

    hour = int(match.group(1))
    minute = int(match.group(2) or 0)
    meridiem = match.group(3)

    if meridiem == "pm" and hour < 12:
        hour += 12
    elif meridiem == "am" and hour == 12:
        hour = 0
    elif meridiem is None and 1 <= hour <= 6:
        # Clinic hours are 09:00-16:00; e.g. "2:30" or "4:00" means 14:30 / 16:00
        hour += 12

    if not (0 <= hour <= 23 and 0 <= minute <= 59):
        return None, f"Time '{raw}' is out of range."
    return f"{hour:02d}:{minute:02d}", None


def validate_playbook_state(
    domain: str,
    slots: dict[str, Any],
    db: BookingDatabase,
) -> dict[str, Any]:
    """
    Validate collected slots against the domain playbook rules AND live backend DB state.

    Returns:
        {
            "playbook": str,
            "valid": bool,
            "missing_slots": [...],
            "validation_errors": [...],
            "normalized_slots": {...},
            "suggestions": {...},
        }
    """
    playbook = load_playbook(domain)
    normalized = dict(slots)
    missing_slots: list[dict[str, Any]] = []
    validation_errors: list[dict[str, str]] = []
    suggestions: dict[str, Any] = {}
    today = date.today()

    # Check presence of required slots first
    for spec in playbook["required_slots"]:
        name = spec["name"]
        val = normalized.get(name)
        if val is None or (isinstance(val, str) and not val.strip()):
            missing_slots.append(spec)

    # Validate phone format (shared across domains)
    phone_key = "patient_phone" if domain == "clinic" else "customer_phone"
    if normalized.get(phone_key):
        digits = re.sub(r"\D", "", str(normalized[phone_key]))
        if len(digits) < 7:
            validation_errors.append(
                {
                    "field": phone_key,
                    "message": "Phone number must contain at least 7 digits.",
                }
            )

    # Validate name length
    name_key = "patient_name" if domain == "clinic" else "customer_name"
    if normalized.get(name_key) and len(str(normalized[name_key]).strip()) < 2:
        validation_errors.append(
            {"field": name_key, "message": "Please provide a valid full name."}
        )

    if domain == "clinic":
        # Validate date
        if normalized.get("date"):
            iso_date, err = normalize_date(str(normalized["date"]))
            if err:
                validation_errors.append({"field": "date", "message": err})
            else:
                normalized["date"] = iso_date
                if date.fromisoformat(iso_date) < today:
                    validation_errors.append(
                        {
                            "field": "date",
                            "message": f"Date {iso_date} is in the past. Please choose today ({today.isoformat()}) or a future date.",
                        }
                    )

        # Validate time_slot
        if normalized.get("time_slot"):
            norm_t, err = normalize_time(str(normalized["time_slot"]))
            if err:
                validation_errors.append({"field": "time_slot", "message": err})
            else:
                normalized["time_slot"] = norm_t
                if norm_t not in DEFAULT_TIME_SLOTS:
                    validation_errors.append(
                        {
                            "field": "time_slot",
                            "message": f"Clinic slots are only at {', '.join(DEFAULT_TIME_SLOTS)} (requested {norm_t}).",
                        }
                    )

        # Validate doctor against DB
        matched_doctor = None
        if normalized.get("doctor_name"):
            matched_doctor = db.find_doctor(str(normalized["doctor_name"]))
            if not matched_doctor:
                docs = db.list_doctors()
                suggestions["doctors"] = docs
                validation_errors.append(
                    {
                        "field": "doctor_name",
                        "message": (
                            f"Could not find doctor '{normalized['doctor_name']}'. "
                            "Available doctors: "
                            + ", ".join(f"{d['name']} ({d['specialty']})" for d in docs)
                        ),
                    }
                )
            else:
                normalized["doctor_name"] = matched_doctor["name"]

        # Validate slot availability in DB when doctor + date + time are all valid so far
        if (
            matched_doctor
            and normalized.get("date")
            and normalized.get("time_slot")
            and not any(e["field"] in {"date", "time_slot"} for e in validation_errors)
        ):
            open_slots = db.get_available_slots(matched_doctor["id"], normalized["date"])
            open_times = [s["time_slot"] for s in open_slots]
            if normalized["time_slot"] not in open_times:
                suggestions["open_slots"] = open_slots
                alt = ", ".join(open_times) if open_times else "none on this date"
                validation_errors.append(
                    {
                        "field": "time_slot",
                        "message": (
                            f"{matched_doctor['name']} is not available at {normalized['time_slot']} "
                            f"on {normalized['date']}. Open slots for that day: {alt}."
                        ),
                    }
                )

    elif domain == "florist":
        # Validate delivery_date
        if normalized.get("delivery_date"):
            iso_date, err = normalize_date(str(normalized["delivery_date"]))
            if err:
                validation_errors.append({"field": "delivery_date", "message": err})
            else:
                normalized["delivery_date"] = iso_date
                if date.fromisoformat(iso_date) < today:
                    validation_errors.append(
                        {
                            "field": "delivery_date",
                            "message": f"Delivery date {iso_date} is in the past. Please choose {today.isoformat()} or later.",
                        }
                    )

        # Validate quantity
        qty_val: int | None = None
        if normalized.get("quantity") is not None and str(normalized.get("quantity")).strip() != "":
            try:
                qty_val = int(normalized["quantity"])
                normalized["quantity"] = qty_val
                if qty_val < 1:
                    validation_errors.append(
                        {"field": "quantity", "message": "Quantity must be at least 1."}
                    )
            except (TypeError, ValueError):
                validation_errors.append(
                    {"field": "quantity", "message": "Quantity must be a positive whole number."}
                )

        # Validate flower item & stock against DB
        if normalized.get("flower_item"):
            flower = db.find_flower(str(normalized["flower_item"]))
            if not flower:
                catalog = db.list_flowers()
                suggestions["catalog"] = catalog
                validation_errors.append(
                    {
                        "field": "flower_item",
                        "message": (
                            f"'{normalized['flower_item']}' is not in our flower catalog. "
                            "Available items: " + ", ".join(f"{f['name']} (${f['unit_price']:.0f}, stock {f['stock']})" for f in catalog)
                        ),
                    }
                )
            else:
                normalized["flower_item"] = flower["name"]
                if flower["stock"] <= 0:
                    suggestions["catalog"] = db.list_flowers()
                    validation_errors.append(
                        {
                            "field": "flower_item",
                            "message": f"{flower['name']} is currently out of stock. Please pick another arrangement.",
                        }
                    )
                elif qty_val is not None and qty_val > flower["stock"]:
                    suggestions["available_stock"] = flower["stock"]
                    validation_errors.append(
                        {
                            "field": "quantity",
                            "message": (
                                f"Only {flower['stock']} units of {flower['name']} are in stock "
                                f"(you requested {qty_val}). Please enter {flower['stock']} or fewer, or choose another bouquet."
                            ),
                        }
                    )

        if normalized.get("delivery_address") and len(str(normalized["delivery_address"]).strip()) < 5:
            validation_errors.append(
                {
                    "field": "delivery_address",
                    "message": "Please provide a complete delivery street address.",
                }
            )

    return {
        "playbook": playbook["name"],
        "valid": len(missing_slots) == 0 and len(validation_errors) == 0,
        "missing_slots": missing_slots,
        "validation_errors": validation_errors,
        "normalized_slots": normalized,
        "suggestions": suggestions,
    }


def verify_booking_persisted(
    domain: str,
    record_id: str,
    db: BookingDatabase,
) -> dict[str, Any]:
    """Post-action playbook verification step: confirm record actually exists in SQLite."""
    if domain == "clinic":
        record = db.get_appointment(record_id)
        return {
            "verified": record is not None and record.get("status") == "confirmed",
            "record": record,
        }
    record = db.get_flower_order(record_id)
    return {
        "verified": record is not None and record.get("status") == "confirmed",
        "record": record,
    }
