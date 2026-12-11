"""Playbook-driven field and backend validation rules."""

import datetime
import re
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Tuple

from backend.database import DatabaseManager, DELIVERY_WINDOWS


@dataclass
class ValidationResult:
    is_valid: bool
    missing_fields: List[str] = field(default_factory=list)
    errors: Dict[str, str] = field(default_factory=dict)
    suggestions: List[str] = field(default_factory=list)


def validate_phone(raw_phone: Any) -> Tuple[bool, str]:
    """Validate and normalize a phone number (7 to 15 digits)."""
    if raw_phone is None:
        return False, "Phone number is required."
    text = str(raw_phone).strip()
    digits = re.sub(r"\D", "", text)
    if len(digits) < 7 or len(digits) > 15:
        return False, f"'{text}' is not a valid phone number. Please provide 7 to 15 digits."
    return True, text


def validate_name(raw_name: Any, role: str = "Name") -> Tuple[bool, str]:
    """Validate that a person's name has at least 2 alphabetic characters."""
    if raw_name is None:
        return False, f"{role} is required."
    cleaned = re.sub(r"\s+", " ", str(raw_name)).strip()
    letters = re.findall(r"[A-Za-z]", cleaned)
    if len(letters) < 2 or len(cleaned) < 2:
        return False, f"'{cleaned}' does not look like a valid {role.lower()}. Please provide a full name."
    return True, cleaned


def validate_address(raw_addr: Any) -> Tuple[bool, str]:
    """Validate delivery address length and alphanumeric content."""
    if raw_addr is None:
        return False, "Delivery address is required."
    cleaned = re.sub(r"\s+", " ", str(raw_addr)).strip()
    if len(cleaned) < 6 or not re.search(r"[A-Za-z0-9]", cleaned):
        return False, "Please provide a complete delivery address (street/building/city)."
    return True, cleaned


def validate_date_format(raw_date: Any) -> Tuple[bool, str]:
    """Ensure date is valid YYYY-MM-DD and not in the past."""
    if raw_date is None:
        return False, "Date is required."
    text = str(raw_date).strip()
    try:
        parsed = datetime.date.fromisoformat(text)
    except ValueError:
        return False, f"'{text}' is not a valid date. Use YYYY-MM-DD (e.g., {(datetime.date.today() + datetime.timedelta(days=1)).isoformat()}) or 'today'/'tomorrow'."
    if parsed < datetime.date.today():
        return False, f"Date {text} is in the past. Please choose today ({datetime.date.today().isoformat()}) or a future date."
    return True, parsed.isoformat()


def validate_clinic_state(
    db: DatabaseManager,
    state: Dict[str, Any],
    required_field_names: Optional[List[str]] = None,
) -> ValidationResult:
    """Validate clinic appointment draft against playbook requirements and live DB slots."""
    required = required_field_names or [
        "doctor_id",
        "slot_date",
        "slot_time",
        "patient_name",
        "patient_phone",
    ]
    missing: List[str] = []
    errors: Dict[str, str] = {}
    suggestions: List[str] = []

    for f_name in required:
        val = state.get(f_name)
        if val is None or (isinstance(val, str) and not val.strip()):
            missing.append(f_name)

    with db.connect() as conn:
        doctor_row = None
        if state.get("doctor_id") is not None:
            doctor_row = conn.execute(
                "SELECT * FROM doctors WHERE id = ?", (state["doctor_id"],)
            ).fetchone()
            if not doctor_row:
                errors["doctor_id"] = f"Doctor ID {state['doctor_id']} was not found."
                docs = conn.execute("SELECT name, specialty FROM doctors ORDER BY id").fetchall()
                suggestions.append(
                    "Available doctors: " + ", ".join(f"{d['name']} ({d['specialty']})" for d in docs)
                )

        if state.get("unknown_doctor_query"):
            errors["doctor_id"] = f"No doctor or specialty matching '{state['unknown_doctor_query']}' was found."
            docs = conn.execute("SELECT name, specialty FROM doctors ORDER BY id").fetchall()
            suggestions.append(
                "Available doctors: " + ", ".join(f"{d['name']} ({d['specialty']})" for d in docs)
            )

        valid_date = None
        if state.get("slot_date"):
            ok, msg = validate_date_format(state["slot_date"])
            if not ok:
                errors["slot_date"] = msg
            else:
                valid_dates = db.get_valid_clinic_dates()
                if msg not in valid_dates:
                    errors["slot_date"] = (
                        f"No clinic schedule is open on {msg}. "
                        f"Available dates: {', '.join(valid_dates)}"
                    )
                else:
                    valid_date = msg

        if state.get("slot_time") and valid_date:
            s_time = str(state["slot_time"]).strip()
            if doctor_row:
                slot = conn.execute(
                    """
                    SELECT * FROM clinic_slots
                    WHERE doctor_id = ? AND slot_date = ? AND slot_time = ?
                    """,
                    (doctor_row["id"], valid_date, s_time),
                ).fetchone()
                if not slot:
                    avail = conn.execute(
                        """
                        SELECT slot_time FROM clinic_slots
                        WHERE doctor_id = ? AND slot_date = ? AND is_booked = 0
                        ORDER BY slot_time
                        """,
                        (doctor_row["id"], valid_date),
                    ).fetchall()
                    avail_times = [r["slot_time"] for r in avail]
                    errors["slot_time"] = (
                        f"{doctor_row['name']} does not have a {s_time} slot on {valid_date}."
                    )
                    if avail_times:
                        suggestions.append(
                            f"Available slots for {doctor_row['name']} on {valid_date}: {', '.join(avail_times)}"
                        )
                elif slot["is_booked"]:
                    avail = conn.execute(
                        """
                        SELECT slot_time FROM clinic_slots
                        WHERE doctor_id = ? AND slot_date = ? AND is_booked = 0
                        ORDER BY slot_time
                        """,
                        (doctor_row["id"], valid_date),
                    ).fetchall()
                    avail_times = [r["slot_time"] for r in avail]
                    errors["slot_time"] = (
                        f"{doctor_row['name']}'s {s_time} slot on {valid_date} is already booked."
                    )
                    if avail_times:
                        suggestions.append(
                            f"Available slots for {doctor_row['name']} on {valid_date}: {', '.join(avail_times)}"
                        )
                    else:
                        suggestions.append(
                            f"{doctor_row['name']} has no remaining slots on {valid_date}. Please choose another date or doctor."
                        )
            else:
                # Check if ANY doctor is available at that date & time
                any_avail = conn.execute(
                    """
                    SELECT d.name, d.specialty
                    FROM clinic_slots cs
                    JOIN doctors d ON d.id = cs.doctor_id
                    WHERE cs.slot_date = ? AND cs.slot_time = ? AND cs.is_booked = 0
                    ORDER BY d.id
                    """,
                    (valid_date, s_time),
                ).fetchall()
                if not any_avail:
                    all_times = conn.execute(
                        """
                        SELECT DISTINCT slot_time FROM clinic_slots
                        WHERE slot_date = ? AND is_booked = 0
                        ORDER BY slot_time
                        """,
                        (valid_date,),
                    ).fetchall()
                    errors["slot_time"] = f"No doctors have an open {s_time} slot on {valid_date}."
                    if all_times:
                        suggestions.append(
                            f"Open times on {valid_date}: {', '.join(r['slot_time'] for r in all_times)}"
                        )

        if state.get("patient_name"):
            ok, msg = validate_name(state["patient_name"], role="Patient name")
            if not ok:
                errors["patient_name"] = msg

        if state.get("patient_phone"):
            ok, msg = validate_phone(state["patient_phone"])
            if not ok:
                errors["patient_phone"] = msg

    is_valid = len(missing) == 0 and len(errors) == 0
    return ValidationResult(
        is_valid=is_valid,
        missing_fields=missing,
        errors=errors,
        suggestions=suggestions,
    )


def validate_florist_state(
    db: DatabaseManager,
    state: Dict[str, Any],
    required_field_names: Optional[List[str]] = None,
) -> ValidationResult:
    """Validate florist order draft against playbook rules and live inventory/delivery slots."""
    required = required_field_names or [
        "flower_id",
        "quantity",
        "delivery_date",
        "delivery_window",
        "delivery_address",
        "customer_name",
        "customer_phone",
    ]
    missing: List[str] = []
    errors: Dict[str, str] = {}
    suggestions: List[str] = []

    for f_name in required:
        val = state.get(f_name)
        if val is None or (isinstance(val, str) and not val.strip()):
            missing.append(f_name)

    with db.connect() as conn:
        flower_row = None
        if state.get("flower_id") is not None:
            flower_row = conn.execute(
                "SELECT * FROM flowers WHERE id = ?", (state["flower_id"],)
            ).fetchone()
            if not flower_row:
                errors["flower_id"] = f"Flower ID {state['flower_id']} was not found in our catalog."
            elif flower_row["stock_qty"] <= 0:
                errors["flower_id"] = (
                    f"{flower_row['name']} is currently out of stock (0 available)."
                )
                in_stock = conn.execute(
                    "SELECT name, stock_qty, unit_price FROM flowers WHERE stock_qty > 0 ORDER BY id"
                ).fetchall()
                suggestions.append(
                    "In-stock alternatives: "
                    + ", ".join(
                        f"{f['name']} (${f['unit_price']:.2f}, {f['stock_qty']} left)"
                        for f in in_stock
                    )
                )

        if state.get("unknown_flower_query"):
            errors["flower_id"] = f"We could not find '{state['unknown_flower_query']}' in our flower catalog."
            in_stock = conn.execute(
                "SELECT name, stock_qty, unit_price FROM flowers WHERE stock_qty > 0 ORDER BY id"
            ).fetchall()
            suggestions.append(
                "Available flowers: "
                + ", ".join(
                    f"{f['name']} (${f['unit_price']:.2f}, {f['stock_qty']} in stock)"
                    for f in in_stock
                )
            )

        if state.get("quantity") is not None:
            try:
                qty = int(state["quantity"])
            except (TypeError, ValueError):
                errors["quantity"] = f"Quantity '{state['quantity']}' must be a positive whole number."
                qty = None
            if qty is not None:
                if qty <= 0:
                    errors["quantity"] = "Quantity must be at least 1."
                elif flower_row and flower_row["stock_qty"] > 0 and qty > flower_row["stock_qty"]:
                    errors["quantity"] = (
                        f"Requested {qty} units of {flower_row['name']}, "
                        f"but only {flower_row['stock_qty']} are currently in stock."
                    )
                    suggestions.append(
                        f"You can order up to {flower_row['stock_qty']} units of {flower_row['name']}, or pick another arrangement."
                    )

        valid_date = None
        if state.get("delivery_date"):
            ok, msg = validate_date_format(state["delivery_date"])
            if not ok:
                errors["delivery_date"] = msg
            else:
                valid_dates = db.get_valid_delivery_dates()
                if msg not in valid_dates:
                    errors["delivery_date"] = (
                        f"No delivery capacity is open on {msg}. "
                        f"Available delivery dates: {', '.join(valid_dates)}"
                    )
                else:
                    valid_date = msg

        if state.get("delivery_window"):
            win = str(state["delivery_window"]).strip()
            if win not in DELIVERY_WINDOWS:
                errors["delivery_window"] = (
                    f"'{win}' is not a valid delivery window. "
                    f"Choose one of: {', '.join(DELIVERY_WINDOWS)}."
                )
            elif valid_date:
                slot = conn.execute(
                    """
                    SELECT * FROM delivery_slots
                    WHERE slot_date = ? AND window = ?
                    """,
                    (valid_date, win),
                ).fetchone()
                if not slot or slot["capacity_remaining"] <= 0:
                    open_wins = conn.execute(
                        """
                        SELECT window FROM delivery_slots
                        WHERE slot_date = ? AND capacity_remaining > 0
                        ORDER BY id
                        """,
                        (valid_date,),
                    ).fetchall()
                    errors["delivery_window"] = (
                        f"The {win} delivery window on {valid_date} is full."
                    )
                    if open_wins:
                        suggestions.append(
                            f"Open delivery windows on {valid_date}: {', '.join(w['window'] for w in open_wins)}"
                        )

        if state.get("delivery_address"):
            ok, msg = validate_address(state["delivery_address"])
            if not ok:
                errors["delivery_address"] = msg

        if state.get("customer_name"):
            ok, msg = validate_name(state["customer_name"], role="Customer name")
            if not ok:
                errors["customer_name"] = msg

        if state.get("customer_phone"):
            ok, msg = validate_phone(state["customer_phone"])
            if not ok:
                errors["customer_phone"] = msg

    is_valid = len(missing) == 0 and len(errors) == 0
    return ValidationResult(
        is_valid=is_valid,
        missing_fields=missing,
        errors=errors,
        suggestions=suggestions,
    )
