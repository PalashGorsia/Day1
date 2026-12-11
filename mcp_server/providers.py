"""Data layer behind the MCP tools.

The clinic side reads a feed that stands in for third-party clinic systems
(data/clinics.json). To connect a real clinic system, write a class with the
same methods as ClinicProvider that calls that system's API, and return it
from get_clinic_provider(). The MCP tools and the agent do not change.

Bookings and orders are kept in a local SQLite file (data/bookings.db).
"""

from __future__ import annotations

import json
import random
import sqlite3
import string
from datetime import date, datetime, timedelta
from pathlib import Path

DATA_DIR = Path(__file__).resolve().parent.parent / "data"
DB_PATH = DATA_DIR / "bookings.db"
WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
MAX_DAYS_AHEAD = 60


class BookingError(Exception):
    """A request the data source cannot fulfil. The message is shown to the agent."""


def _connect() -> sqlite3.Connection:
    DATA_DIR.mkdir(exist_ok=True)
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS appointments (
            ref TEXT PRIMARY KEY,
            clinic_id TEXT NOT NULL,
            doctor_id TEXT NOT NULL,
            date TEXT NOT NULL,
            time TEXT NOT NULL,
            patient_name TEXT NOT NULL,
            patient_phone TEXT NOT NULL,
            reason TEXT,
            status TEXT NOT NULL DEFAULT 'confirmed',
            created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS product_stock (
            product_id TEXT PRIMARY KEY,
            stock INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS orders (
            ref TEXT PRIMARY KEY,
            product_id TEXT NOT NULL,
            quantity INTEGER NOT NULL,
            total INTEGER NOT NULL,
            customer_name TEXT NOT NULL,
            customer_phone TEXT NOT NULL,
            recipient_name TEXT NOT NULL,
            delivery_address TEXT NOT NULL,
            delivery_date TEXT NOT NULL,
            delivery_window TEXT NOT NULL,
            card_message TEXT,
            status TEXT NOT NULL DEFAULT 'confirmed',
            created_at TEXT NOT NULL
        );
        """
    )
    return conn


def _new_ref(prefix: str) -> str:
    return prefix + "-" + "".join(random.choices(string.ascii_uppercase + string.digits, k=6))


def _parse_date(value: str) -> date:
    try:
        d = date.fromisoformat(value)
    except ValueError:
        raise BookingError(f"'{value}' is not a date in YYYY-MM-DD form.")
    if d < date.today():
        raise BookingError(f"{value} is in the past (today is {date.today().isoformat()}).")
    if d > date.today() + timedelta(days=MAX_DAYS_AHEAD):
        raise BookingError(f"Bookings open only {MAX_DAYS_AHEAD} days ahead.")
    return d


def _check_phone(phone: str) -> str:
    digits = "".join(ch for ch in phone if ch.isdigit())
    if len(digits) < 10:
        raise BookingError("Phone number needs at least 10 digits.")
    return phone.strip()


def _now_hhmm() -> str:
    return datetime.now().strftime("%H:%M")


# ---------------------------------------------------------------- clinics


class ClinicProvider:
    """Reads clinics and doctors from the third-party feed; books into SQLite."""

    def __init__(self) -> None:
        feed = json.loads((DATA_DIR / "clinics.json").read_text())
        self.clinics = {c["id"]: c for c in feed["clinics"]}
        self.doctors = {d["id"]: d for d in feed["doctors"]}

    def list_clinics(self, city: str | None, specialty: str | None) -> list[dict]:
        out = []
        for c in self.clinics.values():
            if city and city.lower() not in c["city"].lower():
                continue
            specialties = sorted({d["specialty"] for d in self.doctors.values() if d["clinic_id"] == c["id"]})
            if specialty and not any(specialty.lower() in s.lower() for s in specialties):
                continue
            out.append({**c, "specialties": specialties})
        return out

    def list_doctors(self, clinic_id: str | None, specialty: str | None) -> list[dict]:
        if clinic_id and clinic_id not in self.clinics:
            raise BookingError(f"No clinic with id {clinic_id}.")
        out = []
        for d in self.doctors.values():
            if clinic_id and d["clinic_id"] != clinic_id:
                continue
            if specialty and specialty.lower() not in d["specialty"].lower():
                continue
            out.append({**d, "clinic_name": self.clinics[d["clinic_id"]]["name"]})
        return out

    def _doctor(self, doctor_id: str) -> dict:
        if doctor_id not in self.doctors:
            raise BookingError(f"No doctor with id {doctor_id}.")
        return self.doctors[doctor_id]

    def free_slots(self, doctor_id: str, on: str) -> dict:
        doc = self._doctor(doctor_id)
        day = _parse_date(on)
        weekday = WEEKDAYS[day.weekday()]
        if weekday not in doc["working_days"]:
            return {"doctor_id": doctor_id, "date": on, "slots": [],
                    "note": f"{doc['name']} does not work on {weekday}. Working days: {', '.join(doc['working_days'])}."}
        with _connect() as conn:
            taken = {r["time"] for r in conn.execute(
                "SELECT time FROM appointments WHERE doctor_id=? AND date=? AND status='confirmed'",
                (doctor_id, on))}
        slots = []
        t = datetime.combine(day, datetime.strptime(doc["start"], "%H:%M").time())
        end = datetime.combine(day, datetime.strptime(doc["end"], "%H:%M").time())
        while t + timedelta(minutes=doc["slot_minutes"]) <= end:
            hhmm = t.strftime("%H:%M")
            if hhmm not in taken and t > datetime.now():
                slots.append(hhmm)
            t += timedelta(minutes=doc["slot_minutes"])
        return {"doctor_id": doctor_id, "doctor": doc["name"], "date": on, "weekday": weekday, "slots": slots}

    def book(self, doctor_id: str, on: str, time: str, patient_name: str,
             patient_phone: str, reason: str) -> dict:
        doc = self._doctor(doctor_id)
        if not patient_name.strip():
            raise BookingError("Patient name is required.")
        phone = _check_phone(patient_phone)
        if time not in self.free_slots(doctor_id, on)["slots"]:
            raise BookingError(f"{time} on {on} is not a free slot for {doc['name']}. Look up free slots again.")
        ref = _new_ref("APT")
        with _connect() as conn:
            conn.execute(
                "INSERT INTO appointments (ref, clinic_id, doctor_id, date, time, patient_name, patient_phone, reason, created_at)"
                " VALUES (?,?,?,?,?,?,?,?,?)",
                (ref, doc["clinic_id"], doctor_id, on, time, patient_name.strip(), phone, reason.strip(),
                 datetime.now().isoformat(timespec="seconds")))
        return self.get(ref)

    def get(self, ref: str) -> dict:
        with _connect() as conn:
            row = conn.execute("SELECT * FROM appointments WHERE ref=?", (ref.strip().upper(),)).fetchone()
        if not row:
            raise BookingError(f"No appointment with reference {ref}.")
        appt = dict(row)
        doc = self.doctors[appt["doctor_id"]]
        clinic = self.clinics[appt["clinic_id"]]
        appt.update(doctor=doc["name"], specialty=doc["specialty"], fee=doc["fee"],
                    clinic=clinic["name"], clinic_address=clinic["address"],
                    provider_system=clinic["provider_system"])
        return appt

    def cancel(self, ref: str) -> dict:
        appt = self.get(ref)
        if appt["status"] != "confirmed":
            raise BookingError(f"Appointment {appt['ref']} is already {appt['status']}.")
        with _connect() as conn:
            conn.execute("UPDATE appointments SET status='cancelled' WHERE ref=?", (appt["ref"],))
        return self.get(appt["ref"])


# ---------------------------------------------------------------- florist


class FloristProvider:
    def __init__(self) -> None:
        feed = json.loads((DATA_DIR / "florist.json").read_text())
        self.shop = feed["shop"]
        self.products = {p["id"]: p for p in feed["products"]}
        self.windows = feed["delivery_windows"]
        with _connect() as conn:
            for p in feed["products"]:
                conn.execute("INSERT OR IGNORE INTO product_stock (product_id, stock) VALUES (?,?)",
                             (p["id"], p["stock"]))

    def _stock(self, conn: sqlite3.Connection, product_id: str) -> int:
        row = conn.execute("SELECT stock FROM product_stock WHERE product_id=?", (product_id,)).fetchone()
        return row["stock"] if row else 0

    def list_products(self, occasion: str | None, max_price: int | None) -> dict:
        out = []
        with _connect() as conn:
            for p in self.products.values():
                if occasion and not any(occasion.lower() in o for o in p["occasions"]):
                    continue
                if max_price is not None and p["price"] > max_price:
                    continue
                out.append({**p, "stock": self._stock(conn, p["id"])})
        return {"shop": self.shop["name"], "delivery_fee": self.shop["delivery_fee"],
                "delivery_cities": self.shop["delivery_cities"], "products": out}

    def delivery_windows(self, on: str) -> dict:
        day = _parse_date(on)
        with _connect() as conn:
            used = dict(conn.execute(
                "SELECT delivery_window, COUNT(*) FROM orders WHERE delivery_date=? AND status='confirmed'"
                " GROUP BY delivery_window", (on,)).fetchall())
        out = []
        for name, w in self.windows.items():
            left = w["capacity"] - used.get(name, 0)
            # Same day: the window must start at least 2 hours from now.
            too_late = day == date.today() and (
                datetime.combine(day, datetime.strptime(w["from"], "%H:%M").time())
                < datetime.now() + timedelta(hours=2))
            out.append({"window": name, "from": w["from"], "to": w["to"],
                        "available": left > 0 and not too_late, "places_left": max(left, 0)})
        return {"date": on, "windows": out}

    def place_order(self, product_id: str, quantity: int, customer_name: str, customer_phone: str,
                    recipient_name: str, delivery_address: str, delivery_date: str,
                    delivery_window: str, card_message: str) -> dict:
        if product_id not in self.products:
            raise BookingError(f"No product with id {product_id}.")
        if quantity < 1:
            raise BookingError("Quantity must be at least 1.")
        for label, value in (("Customer name", customer_name), ("Recipient name", recipient_name),
                             ("Delivery address", delivery_address)):
            if not value.strip():
                raise BookingError(f"{label} is required.")
        if not any(c.lower() in delivery_address.lower() for c in self.shop["delivery_cities"]):
            raise BookingError(f"We deliver only in: {', '.join(self.shop['delivery_cities'])}. "
                               "The address must name the city.")
        phone = _check_phone(customer_phone)
        windows = {w["window"]: w for w in self.delivery_windows(delivery_date)["windows"]}
        if delivery_window not in windows:
            raise BookingError(f"Delivery window must be one of: {', '.join(windows)}.")
        if not windows[delivery_window]["available"]:
            raise BookingError(f"The {delivery_window} window on {delivery_date} is not available.")
        product = self.products[product_id]
        ref = _new_ref("ORD")
        with _connect() as conn:
            stock = self._stock(conn, product_id)
            if stock < quantity:
                raise BookingError(f"Only {stock} of {product['name']} left.")
            conn.execute("UPDATE product_stock SET stock=stock-? WHERE product_id=?", (quantity, product_id))
            conn.execute(
                "INSERT INTO orders (ref, product_id, quantity, total, customer_name, customer_phone, recipient_name,"
                " delivery_address, delivery_date, delivery_window, card_message, created_at)"
                " VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
                (ref, product_id, quantity, product["price"] * quantity + self.shop["delivery_fee"],
                 customer_name.strip(), phone, recipient_name.strip(), delivery_address.strip(),
                 delivery_date, delivery_window, card_message.strip(), datetime.now().isoformat(timespec="seconds")))
        return self.get(ref)

    def get(self, ref: str) -> dict:
        with _connect() as conn:
            row = conn.execute("SELECT * FROM orders WHERE ref=?", (ref.strip().upper(),)).fetchone()
        if not row:
            raise BookingError(f"No order with reference {ref}.")
        order = dict(row)
        order["product"] = self.products[order["product_id"]]["name"]
        return order


def get_clinic_provider() -> ClinicProvider:
    return ClinicProvider()


def get_florist_provider() -> FloristProvider:
    return FloristProvider()
