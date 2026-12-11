"""Tools = the agent's "body". Each function talks to the database and
returns a JSON string the LLM can read. TOOL_SCHEMAS describes them to the LLM."""
import json
import sqlite3
from datetime import date, datetime

from db import (CLINIC_SLOTS, DELIVERY_SLOTS, MAX_ORDERS_PER_DELIVERY_SLOT,
                get_conn)


class ToolError(Exception):
    """Raised for bad input; the message is shown to the LLM so it can recover."""


def _parse_date(value: str) -> date:
    try:
        d = datetime.strptime(value, "%Y-%m-%d").date()
    except ValueError:
        raise ToolError(f"Invalid date '{value}'. Use YYYY-MM-DD.")
    if d < date.today():
        raise ToolError(f"{value} is in the past. Today is {date.today().isoformat()}.")
    return d


# ---------------------------------------------------------------- Clinic
def list_doctors() -> dict:
    with get_conn() as conn:
        rows = conn.execute("SELECT * FROM doctors").fetchall()
    return {"doctors": [dict(r) for r in rows]}


def get_available_slots(doctor_id: int, date_str: str) -> dict:
    d = _parse_date(date_str)
    with get_conn() as conn:
        doc = conn.execute("SELECT * FROM doctors WHERE id=?", (doctor_id,)).fetchone()
        if not doc:
            raise ToolError(f"No doctor with id {doctor_id}.")
        day = d.strftime("%a")
        if day not in doc["working_days"].split(","):
            return {"doctor": doc["name"], "date": date_str, "available_slots": [],
                    "note": f"{doc['name']} does not work on {day}. Works on: {doc['working_days']}."}
        taken = {r["time"] for r in conn.execute(
            "SELECT time FROM appointments WHERE doctor_id=? AND date=?", (doctor_id, date_str))}
    now = datetime.now().strftime("%H:%M") if d == date.today() else "00:00"  # no past times today
    return {"doctor": doc["name"], "date": date_str,
            "available_slots": [s for s in CLINIC_SLOTS if s not in taken and s > now]}


def book_appointment(patient_name: str, phone: str, doctor_id: int,
                     date_str: str, time: str, reason: str) -> dict:
    slots = get_available_slots(doctor_id, date_str)
    if time not in slots["available_slots"]:
        raise ToolError(f"{time} is not available. Free slots: {slots['available_slots']}")
    try:
        with get_conn() as conn:
            cur = conn.execute(
                "INSERT INTO appointments (patient_name, phone, doctor_id, date, time, reason)"
                " VALUES (?,?,?,?,?,?)",
                (patient_name, phone, doctor_id, date_str, time, reason))
    except sqlite3.IntegrityError:
        raise ToolError("That slot was just taken. Please pick another.")
    return {"status": "confirmed", "appointment_id": cur.lastrowid,
            "doctor": slots["doctor"], "date": date_str, "time": time,
            "patient_name": patient_name}


# ---------------------------------------------------------------- Florist
def list_flowers() -> dict:
    with get_conn() as conn:
        rows = conn.execute("SELECT * FROM flowers WHERE stock > 0").fetchall()
    return {"flowers": [dict(r) for r in rows], "currency": "INR"}


def check_delivery_slots(date_str: str) -> dict:
    _parse_date(date_str)
    with get_conn() as conn:
        counts = dict(conn.execute(
            "SELECT delivery_slot, COUNT(*) FROM orders WHERE delivery_date=? GROUP BY delivery_slot",
            (date_str,)).fetchall())
    return {"date": date_str, "available_slots": [
        s for s in DELIVERY_SLOTS if counts.get(s, 0) < MAX_ORDERS_PER_DELIVERY_SLOT]}


def place_order(customer_name: str, phone: str, items: list, delivery_date: str,
                delivery_slot: str, address: str, card_message: str) -> dict:
    if not items:
        raise ToolError("Order has no items.")
    if delivery_slot not in check_delivery_slots(delivery_date)["available_slots"]:
        raise ToolError(f"Delivery slot '{delivery_slot}' is not available on {delivery_date}.")
    total, lines = 0.0, []
    with get_conn() as conn:
        for item in items:
            f = conn.execute("SELECT * FROM flowers WHERE id=?", (item["flower_id"],)).fetchone()
            if not f:
                raise ToolError(f"No flower with id {item['flower_id']}.")
            qty = int(item["quantity"])
            if qty <= 0:
                raise ToolError("Quantity must be at least 1.")
            if qty > f["stock"]:
                raise ToolError(f"Only {f['stock']} {f['color']} {f['name']}s in stock.")
            total += qty * f["price_per_stem"]
            lines.append({"flower": f"{f['color']} {f['name']}", "quantity": qty,
                          "subtotal": qty * f["price_per_stem"]})
        for item in items:
            conn.execute("UPDATE flowers SET stock = stock - ? WHERE id=?",
                         (int(item["quantity"]), item["flower_id"]))
        cur = conn.execute(
            "INSERT INTO orders (customer_name, phone, items_json, total, delivery_date,"
            " delivery_slot, address, note) VALUES (?,?,?,?,?,?,?,?)",
            (customer_name, phone, json.dumps(lines), total, delivery_date,
             delivery_slot, address, card_message))
    return {"status": "confirmed", "order_id": cur.lastrowid, "items": lines,
            "total_inr": total, "delivery_date": delivery_date, "delivery_slot": delivery_slot}


# ---------------------------------------------------------------- Shared
def get_booking(kind: str, booking_id: int) -> dict:
    table = {"appointment": "appointments", "order": "orders"}.get(kind)
    if not table:
        raise ToolError("kind must be 'appointment' or 'order'.")
    with get_conn() as conn:
        row = conn.execute(f"SELECT * FROM {table} WHERE id=?", (booking_id,)).fetchone()
    if not row:
        raise ToolError(f"No {kind} with id {booking_id}.")
    return dict(row)


# ---------------------------------------------------------------- Registry
def _obj(props: dict) -> dict:
    """JSON schema object: every property required, no extras."""
    return {"type": "object", "properties": props,
            "required": list(props), "additionalProperties": False}


DATE = {"type": "string", "description": "Date in YYYY-MM-DD format"}

TOOL_SCHEMAS = [
    {"name": "list_doctors",
     "description": "CLINIC. List all doctors with id, specialty and working days.",
     "input_schema": _obj({})},
    {"name": "get_available_slots",
     "description": "CLINIC. Get free appointment times for a doctor on a date.",
     "input_schema": _obj({"doctor_id": {"type": "integer"}, "date": DATE})},
    {"name": "book_appointment",
     "description": "CLINIC. Book an appointment. Only call after the patient has confirmed all details.",
     "input_schema": _obj({
         "patient_name": {"type": "string"}, "phone": {"type": "string"},
         "doctor_id": {"type": "integer"}, "date": DATE,
         "time": {"type": "string", "description": "HH:MM, must be one of the available slots"},
         "reason": {"type": "string", "description": "Short reason for visit"}})},
    {"name": "list_flowers",
     "description": "FLORIST. List flowers in stock with id, color, price per stem (INR) and stock.",
     "input_schema": _obj({})},
    {"name": "check_delivery_slots",
     "description": "FLORIST. Get available delivery time windows for a date.",
     "input_schema": _obj({"date": DATE})},
    {"name": "place_order",
     "description": "FLORIST. Place a flower order. Only call after the customer has confirmed all details.",
     "input_schema": _obj({
         "customer_name": {"type": "string"}, "phone": {"type": "string"},
         "items": {"type": "array", "items": _obj({
             "flower_id": {"type": "integer"}, "quantity": {"type": "integer"}})},
         "delivery_date": DATE,
         "delivery_slot": {"type": "string", "description": "One of the available delivery windows"},
         "address": {"type": "string"},
         "card_message": {"type": "string", "description": "Message for the card, or empty string"}})},
    {"name": "get_booking",
     "description": "Look up an existing clinic appointment or florist order by id.",
     "input_schema": _obj({"kind": {"type": "string", "enum": ["appointment", "order"]},
                           "booking_id": {"type": "integer"}})},
]

_FUNCS = {
    "list_doctors": lambda a: list_doctors(),
    "get_available_slots": lambda a: get_available_slots(a["doctor_id"], a["date"]),
    "book_appointment": lambda a: book_appointment(a["patient_name"], a["phone"], a["doctor_id"],
                                                   a["date"], a["time"], a["reason"]),
    "list_flowers": lambda a: list_flowers(),
    "check_delivery_slots": lambda a: check_delivery_slots(a["date"]),
    "place_order": lambda a: place_order(a["customer_name"], a["phone"], a["items"],
                                         a["delivery_date"], a["delivery_slot"],
                                         a["address"], a["card_message"]),
    "get_booking": lambda a: get_booking(a["kind"], a["booking_id"]),
}


def run_tool(name: str, args: dict) -> tuple[str, bool]:
    """Execute a tool. Returns (json_result, is_error)."""
    if name not in _FUNCS:
        return json.dumps({"error": f"Unknown tool {name}"}), True
    try:
        return json.dumps(_FUNCS[name](args)), False
    except ToolError as e:
        return json.dumps({"error": str(e)}), True
    except (KeyError, TypeError, ValueError) as e:
        return json.dumps({"error": f"Bad arguments: {e}"}), True
