"""Tools the agents can call. Every DB read/write goes through here, with validation."""
import json
from typing import Any, Callable

from .db import get_conn


def _rows(rows) -> list[dict]:
    return [dict(r) for r in rows]


# ---------------------------------------------------------------- shared tools
def find_or_create_patient(name: str, phone: str) -> dict:
    phone = "".join(ch for ch in phone if ch.isdigit())
    if len(phone) < 10:
        return {"error": "Phone number must have at least 10 digits."}
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM patients WHERE phone = ?", (phone,)).fetchone()
        if row:
            return {"patient": dict(row), "new": False}
        cur = conn.execute("INSERT INTO patients (name, phone) VALUES (?, ?)", (name, phone))
        return {"patient": {"id": cur.lastrowid, "name": name, "phone": phone}, "new": True}


def escalate_to_staff(summary: str) -> dict:
    with get_conn() as conn:
        cur = conn.execute("INSERT INTO escalations (summary) VALUES (?)", (summary,))
    return {"ticket_id": cur.lastrowid, "message": "Clinic staff will call the patient shortly."}


# ----------------------------------------------------------- appointment tools
def list_doctors(specialty: str = "") -> dict:
    with get_conn() as conn:
        if specialty:
            rows = conn.execute(
                "SELECT * FROM doctors WHERE specialty LIKE ?", (f"%{specialty}%",)
            ).fetchall()
        else:
            rows = conn.execute("SELECT * FROM doctors").fetchall()
    return {"doctors": _rows(rows)}


def check_availability(doctor_id: int, slot_date: str) -> dict:
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT id AS slot_id, slot_date, slot_time FROM slots "
            "WHERE doctor_id = ? AND slot_date = ? AND is_booked = 0 ORDER BY slot_time",
            (doctor_id, slot_date),
        ).fetchall()
        if not rows:
            nxt = conn.execute(
                "SELECT DISTINCT slot_date FROM slots WHERE doctor_id = ? AND is_booked = 0 "
                "AND slot_date > ? ORDER BY slot_date LIMIT 3",
                (doctor_id, slot_date),
            ).fetchall()
            return {"available_slots": [], "next_available_dates": [r[0] for r in nxt]}
    return {"available_slots": _rows(rows)}


def book_appointment(patient_id: int, slot_id: int, reason: str) -> dict:
    with get_conn() as conn:
        slot = conn.execute(
            "SELECT s.*, d.name AS doctor, d.fee FROM slots s JOIN doctors d ON d.id = s.doctor_id "
            "WHERE s.id = ?",
            (slot_id,),
        ).fetchone()
        if not slot:
            return {"error": "Slot not found."}
        if slot["is_booked"]:
            return {"error": "Slot already booked. Please choose another slot."}
        conn.execute("UPDATE slots SET is_booked = 1 WHERE id = ?", (slot_id,))
        cur = conn.execute(
            "INSERT INTO appointments (patient_id, slot_id, reason) VALUES (?, ?, ?)",
            (patient_id, slot_id, reason),
        )
    return {
        "appointment_id": cur.lastrowid,
        "doctor": slot["doctor"],
        "date": slot["slot_date"],
        "time": slot["slot_time"],
        "fee": slot["fee"],
        "status": "BOOKED",
    }


def list_patient_appointments(patient_id: int) -> dict:
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT a.id AS appointment_id, d.name AS doctor, s.slot_date, s.slot_time, a.status, a.reason "
            "FROM appointments a JOIN slots s ON s.id = a.slot_id JOIN doctors d ON d.id = s.doctor_id "
            "WHERE a.patient_id = ? ORDER BY s.slot_date, s.slot_time",
            (patient_id,),
        ).fetchall()
    return {"appointments": _rows(rows)}


def cancel_appointment(appointment_id: int) -> dict:
    with get_conn() as conn:
        appt = conn.execute("SELECT * FROM appointments WHERE id = ?", (appointment_id,)).fetchone()
        if not appt:
            return {"error": "Appointment not found."}
        if appt["status"] != "BOOKED":
            return {"error": f"Appointment is already {appt['status']}."}
        conn.execute("UPDATE appointments SET status = 'CANCELLED' WHERE id = ?", (appointment_id,))
        conn.execute("UPDATE slots SET is_booked = 0 WHERE id = ?", (appt["slot_id"],))
    return {"appointment_id": appointment_id, "status": "CANCELLED"}


def reschedule_appointment(appointment_id: int, new_slot_id: int) -> dict:
    with get_conn() as conn:
        appt = conn.execute("SELECT * FROM appointments WHERE id = ?", (appointment_id,)).fetchone()
        if not appt or appt["status"] != "BOOKED":
            return {"error": "Active appointment not found."}
        new = conn.execute("SELECT * FROM slots WHERE id = ?", (new_slot_id,)).fetchone()
        if not new or new["is_booked"]:
            return {"error": "New slot is not available."}
        conn.execute("UPDATE slots SET is_booked = 0 WHERE id = ?", (appt["slot_id"],))
        conn.execute("UPDATE slots SET is_booked = 1 WHERE id = ?", (new_slot_id,))
        conn.execute("UPDATE appointments SET slot_id = ? WHERE id = ?", (new_slot_id, appointment_id))
    return {"appointment_id": appointment_id, "date": new["slot_date"], "time": new["slot_time"], "status": "RESCHEDULED"}


# ----------------------------------------------------------------- order tools
def search_catalog(query: str, category: str = "") -> dict:
    sql = "SELECT id AS item_id, name, category, price, stock, needs_prescription FROM catalog WHERE name LIKE ?"
    params: list[Any] = [f"%{query}%"]
    if category:
        sql += " AND category = ?"
        params.append(category.upper())
    with get_conn() as conn:
        rows = conn.execute(sql, params).fetchall()
    return {"items": _rows(rows)}


def create_order(patient_id: int, items: list[dict], delivery_type: str, address: str = "",
                 has_prescription: bool = False) -> dict:
    delivery_type = delivery_type.upper()
    if delivery_type not in ("PICKUP", "HOME_DELIVERY"):
        return {"error": "delivery_type must be PICKUP or HOME_DELIVERY."}
    if delivery_type == "HOME_DELIVERY" and not address.strip():
        return {"error": "Address is required for home delivery."}
    if not items:
        return {"error": "Order has no items."}

    with get_conn() as conn:
        lines, total = [], 0
        for it in items:
            item_id, qty = int(it["item_id"]), int(it["quantity"])
            if qty <= 0:
                return {"error": f"Invalid quantity for item {item_id}."}
            row = conn.execute("SELECT * FROM catalog WHERE id = ?", (item_id,)).fetchone()
            if not row:
                return {"error": f"Item {item_id} not found."}
            if row["needs_prescription"] and not has_prescription:
                return {"error": f"'{row['name']}' needs a valid prescription. Ask the patient to upload it at the counter / WhatsApp."}
            if row["stock"] < qty:
                return {"error": f"Only {row['stock']} of '{row['name']}' in stock."}
            lines.append((row, qty))
            total += row["price"] * qty

        if delivery_type == "HOME_DELIVERY" and total < 500:
            total += 50  # delivery charge
        cur = conn.execute(
            "INSERT INTO orders (patient_id, total, delivery_type, address) VALUES (?, ?, ?, ?)",
            (patient_id, total, delivery_type, address),
        )
        order_id = cur.lastrowid
        for row, qty in lines:
            conn.execute(
                "INSERT INTO order_items (order_id, item_id, quantity, price) VALUES (?, ?, ?, ?)",
                (order_id, row["id"], qty, row["price"]),
            )
            if row["category"] == "MEDICINE":
                conn.execute("UPDATE catalog SET stock = stock - ? WHERE id = ?", (qty, row["id"]))
    return {
        "order_id": order_id,
        "items": [{"name": r["name"], "quantity": q, "price": r["price"]} for r, q in lines],
        "total": total,
        "delivery_type": delivery_type,
        "status": "PLACED",
    }


def get_order_status(order_id: int) -> dict:
    with get_conn() as conn:
        order = conn.execute("SELECT * FROM orders WHERE id = ?", (order_id,)).fetchone()
        if not order:
            return {"error": "Order not found."}
        items = conn.execute(
            "SELECT c.name, oi.quantity, oi.price FROM order_items oi JOIN catalog c ON c.id = oi.item_id "
            "WHERE oi.order_id = ?",
            (order_id,),
        ).fetchall()
    return {"order": dict(order), "items": _rows(items)}


def cancel_order(order_id: int) -> dict:
    with get_conn() as conn:
        order = conn.execute("SELECT * FROM orders WHERE id = ?", (order_id,)).fetchone()
        if not order:
            return {"error": "Order not found."}
        if order["status"] != "PLACED":
            return {"error": f"Order is {order['status']} and can no longer be cancelled."}
        conn.execute("UPDATE orders SET status = 'CANCELLED' WHERE id = ?", (order_id,))
        for it in conn.execute("SELECT * FROM order_items WHERE order_id = ?", (order_id,)).fetchall():
            conn.execute(
                "UPDATE catalog SET stock = stock + ? WHERE id = ? AND category = 'MEDICINE'",
                (it["quantity"], it["item_id"]),
            )
    return {"order_id": order_id, "status": "CANCELLED"}


# ------------------------------------------------------------ JSON schemas
def _obj(props: dict, required: list[str]) -> dict:
    return {"type": "object", "properties": props, "required": required}


INT = {"type": "integer"}
STR = {"type": "string"}

SCHEMAS: dict[str, dict] = {
    "find_or_create_patient": {
        "description": "Look up a patient by phone number, or register them if new. Call this before booking or ordering.",
        "input_schema": _obj({"name": STR, "phone": {"type": "string", "description": "10-digit mobile number"}}, ["name", "phone"]),
    },
    "escalate_to_staff": {
        "description": "Hand the conversation to human clinic staff (medical questions, emergencies, complaints, anything you cannot do).",
        "input_schema": _obj({"summary": {"type": "string", "description": "Short summary incl. patient name/phone and the issue"}}, ["summary"]),
    },
    "list_doctors": {
        "description": "List clinic doctors with specialty and consultation fee. Optionally filter by specialty.",
        "input_schema": _obj({"specialty": {"type": "string", "description": "e.g. Pediatrician; empty for all"}}, []),
    },
    "check_availability": {
        "description": "Get free slots for a doctor on a date (YYYY-MM-DD). Returns next available dates if none.",
        "input_schema": _obj({"doctor_id": INT, "slot_date": {"type": "string", "description": "YYYY-MM-DD"}}, ["doctor_id", "slot_date"]),
    },
    "book_appointment": {
        "description": "Book a slot for a patient. Only call AFTER the patient has confirmed doctor, date and time.",
        "input_schema": _obj({"patient_id": INT, "slot_id": INT, "reason": {"type": "string", "description": "Short reason for visit"}}, ["patient_id", "slot_id", "reason"]),
    },
    "list_patient_appointments": {
        "description": "List a patient's appointments.",
        "input_schema": _obj({"patient_id": INT}, ["patient_id"]),
    },
    "cancel_appointment": {
        "description": "Cancel an appointment. Only after the patient confirms.",
        "input_schema": _obj({"appointment_id": INT}, ["appointment_id"]),
    },
    "reschedule_appointment": {
        "description": "Move an appointment to a new free slot (same or different doctor). Only after the patient confirms.",
        "input_schema": _obj({"appointment_id": INT, "new_slot_id": INT}, ["appointment_id", "new_slot_id"]),
    },
    "search_catalog": {
        "description": "Search medicines and lab tests by name. category is MEDICINE or LAB_TEST (optional).",
        "input_schema": _obj({"query": STR, "category": {"type": "string", "enum": ["", "MEDICINE", "LAB_TEST"]}}, ["query"]),
    },
    "create_order": {
        "description": "Place an order for medicines / lab tests. Only call AFTER the patient confirmed items, quantities, total and delivery type.",
        "input_schema": _obj(
            {
                "patient_id": INT,
                "items": {
                    "type": "array",
                    "items": _obj({"item_id": INT, "quantity": INT}, ["item_id", "quantity"]),
                },
                "delivery_type": {"type": "string", "enum": ["PICKUP", "HOME_DELIVERY"]},
                "address": {"type": "string", "description": "Required for HOME_DELIVERY"},
                "has_prescription": {"type": "boolean", "description": "True only if patient says they have a valid prescription"},
            },
            ["patient_id", "items", "delivery_type"],
        ),
    },
    "get_order_status": {
        "description": "Get status and items of an order.",
        "input_schema": _obj({"order_id": INT}, ["order_id"]),
    },
    "cancel_order": {
        "description": "Cancel a PLACED order. Only after the patient confirms.",
        "input_schema": _obj({"order_id": INT}, ["order_id"]),
    },
}

FUNCTIONS: dict[str, Callable[..., dict]] = {
    name: globals()[name] for name in SCHEMAS
}


def tool_defs(names: list[str]) -> list[dict]:
    return [{"name": n, **SCHEMAS[n]} for n in names]


def run_tool(name: str, args: dict) -> str:
    try:
        result = FUNCTIONS[name](**args)
    except Exception as e:  # return errors to the model instead of crashing
        result = {"error": f"{type(e).__name__}: {e}"}
    return json.dumps(result, default=str)
