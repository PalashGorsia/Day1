"""Plain business logic. Each function returns a dict; errors are {"error": "..."}."""
import re
from datetime import date

from . import db as store

# Clinic hours: 09:00-17:00 in 30-minute slots
SLOTS = [f"{(540 + i * 30) // 60:02d}:{(540 + i * 30) % 60:02d}" for i in range(16)]


def _bad_date(d: str):
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", d):
        return "Date must be YYYY-MM-DD"
    try:
        if date.fromisoformat(d) < date.today():
            return "Date is in the past"
    except ValueError:
        return "Invalid date"
    return None


def _doctor(db, name):
    return next((x for x in db["doctors"] if x["name"].lower() == name.lower()), None)


# ---- clinic ----
def list_doctors():
    return {"doctors": store.load()["doctors"]}


def check_available_slots(date_: str, doctor: str):
    if msg := _bad_date(date_):
        return {"error": msg}
    db = store.load()
    doc = _doctor(db, doctor)
    if not doc:
        return {"error": f"Unknown doctor: {doctor}"}
    taken = {a["time"] for a in db["appointments"]
             if a["date"] == date_ and a["doctor"] == doc["name"] and a["status"] == "booked"}
    return {"date": date_, "doctor": doc["name"], "free": [s for s in SLOTS if s not in taken]}


def book_appointment(patient: str, doctor: str, date_: str, time: str):
    if msg := _bad_date(date_):
        return {"error": msg}
    db = store.load()
    doc = _doctor(db, doctor)
    if not doc:
        return {"error": f"Unknown doctor: {doctor}"}
    if time not in SLOTS:
        return {"error": "Time must be a 30-minute slot between 09:00 and 16:30 (HH:MM)"}
    if any(a["date"] == date_ and a["time"] == time and a["doctor"] == doc["name"] and a["status"] == "booked"
           for a in db["appointments"]):
        return {"error": "That slot is already taken"}
    appt = {"id": store.new_id("APT"), "patient": patient, "doctor": doc["name"],
            "date": date_, "time": time, "status": "booked"}
    db["appointments"].append(appt)
    store.save(db)
    return appt


def cancel_appointment(id_: str):
    db = store.load()
    appt = next((a for a in db["appointments"] if a["id"].lower() == id_.lower()), None)
    if not appt:
        return {"error": f"No appointment {id_}"}
    appt["status"] = "cancelled"
    store.save(db)
    return appt


# ---- flower shop ----
def list_flowers():
    return {"flowers": store.load()["flowers"]}


def create_order(customer: str, items: list, delivery_date: str, address: str):
    if msg := _bad_date(delivery_date):
        return {"error": msg}
    db = store.load()
    lines, total = [], 0
    for it in items:
        name = str(it.get("flower", "")).lower().strip()
        flower = next((f for f in db["flowers"] if f["name"] in (name, name.rstrip("s"))), None)
        qty = int(it.get("quantity", 0))
        if not flower:
            return {"error": f"We don't stock: {it.get('flower')}"}
        if qty <= 0:
            return {"error": "Quantity must be positive"}
        sub = flower["price_per_stem"] * qty
        total += sub
        lines.append({"flower": flower["name"], "quantity": qty, "subtotal": sub})
    if not lines:
        return {"error": "No items"}
    order = {"id": store.new_id("ORD"), "customer": customer, "items": lines, "total": total,
             "delivery_date": delivery_date, "address": address, "status": "confirmed"}
    db["orders"].append(order)
    store.save(db)
    return order


def check_order_status(id_: str):
    order = next((o for o in store.load()["orders"] if o["id"].lower() == id_.lower()), None)
    return order or {"error": f"No order {id_}"}
