"""SQLite persistence layer for Clinic appointments and Florist orders."""

from __future__ import annotations

import sqlite3
import uuid
from contextlib import contextmanager
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any, Iterator

DEFAULT_DB_PATH = Path(__file__).resolve().parent.parent / "data" / "bookings.db"

SEED_DOCTORS = [
    ("DOC-01", "Dr. Ananya Sharma", "General Physician", 50.0),
    ("DOC-02", "Dr. Rohan Mehta", "Dermatologist", 75.0),
    ("DOC-03", "Dr. Priya Nair", "Pediatrician", 65.0),
    ("DOC-04", "Dr. Vikram Patel", "Cardiologist", 110.0),
]

DEFAULT_TIME_SLOTS = ["09:00", "10:30", "12:00", "14:30", "16:00"]

SEED_FLOWERS = [
    ("FLW-01", "Red Roses Bouquet", "Classic dozen crimson roses wrapped in kraft paper", 35.0, 12),
    ("FLW-02", "White Lilies Arrangement", "Fragrant Oriental white lilies in a ceramic vase", 45.0, 8),
    ("FLW-03", "Sunflowers & Daisies Mix", "Bright cheerful seasonal bouquet", 28.0, 15),
    ("FLW-04", "Orchid Elegance Vase", "Phalaenopsis orchid arrangement for special occasions", 60.0, 5),
    ("FLW-05", "Pastel Tulip Bundle", "Fresh Dutch tulips in soft pink and cream tones", 40.0, 10),
]


class BookingDatabase:
    """Manages Clinic and Florist tables in SQLite with deterministic seeding."""

    def __init__(self, db_path: str | Path = DEFAULT_DB_PATH) -> None:
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self.init_and_seed()

    @contextmanager
    def _connect(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(str(self.db_path), timeout=10.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON;")
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def init_and_seed(self, force_reset: bool = False) -> None:
        """Create schema and populate seed data if empty (or on reset)."""
        with self._connect() as conn:
            if force_reset:
                conn.executescript(
                    """
                    DROP TABLE IF EXISTS appointments;
                    DROP TABLE IF EXISTS doctor_slots;
                    DROP TABLE IF EXISTS doctors;
                    DROP TABLE IF EXISTS flower_orders;
                    DROP TABLE IF EXISTS flowers;
                    """
                )

            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS doctors (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    specialty TEXT NOT NULL,
                    consultation_fee REAL NOT NULL
                );

                CREATE TABLE IF NOT EXISTS doctor_slots (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    doctor_id TEXT NOT NULL REFERENCES doctors(id),
                    slot_date TEXT NOT NULL,
                    time_slot TEXT NOT NULL,
                    is_booked INTEGER NOT NULL DEFAULT 0,
                    UNIQUE(doctor_id, slot_date, time_slot)
                );

                CREATE TABLE IF NOT EXISTS appointments (
                    booking_id TEXT PRIMARY KEY,
                    patient_name TEXT NOT NULL,
                    patient_phone TEXT NOT NULL,
                    doctor_id TEXT NOT NULL REFERENCES doctors(id),
                    doctor_name TEXT NOT NULL,
                    date TEXT NOT NULL,
                    time_slot TEXT NOT NULL,
                    reason TEXT NOT NULL,
                    status TEXT NOT NULL DEFAULT 'confirmed',
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS flowers (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    description TEXT NOT NULL,
                    unit_price REAL NOT NULL,
                    stock INTEGER NOT NULL CHECK(stock >= 0)
                );

                CREATE TABLE IF NOT EXISTS flower_orders (
                    order_id TEXT PRIMARY KEY,
                    customer_name TEXT NOT NULL,
                    customer_phone TEXT NOT NULL,
                    flower_id TEXT NOT NULL REFERENCES flowers(id),
                    flower_name TEXT NOT NULL,
                    quantity INTEGER NOT NULL CHECK(quantity > 0),
                    unit_price REAL NOT NULL,
                    total_price REAL NOT NULL,
                    delivery_date TEXT NOT NULL,
                    delivery_address TEXT NOT NULL,
                    card_message TEXT NOT NULL DEFAULT '',
                    status TEXT NOT NULL DEFAULT 'confirmed',
                    created_at TEXT NOT NULL
                );
                """
            )

            doctor_count = conn.execute("SELECT COUNT(*) FROM doctors").fetchone()[0]
            if doctor_count == 0:
                conn.executemany(
                    "INSERT INTO doctors (id, name, specialty, consultation_fee) VALUES (?, ?, ?, ?)",
                    SEED_DOCTORS,
                )
                today = date.today()
                slot_rows = []
                for day_offset in range(0, 7):
                    slot_date = (today + timedelta(days=day_offset)).isoformat()
                    for doc_id, _, _, _ in SEED_DOCTORS:
                        for slot in DEFAULT_TIME_SLOTS:
                            # Pre-mark one slot booked on day 1 to showcase conflict/retry loop!
                            is_booked = 1 if (day_offset == 1 and doc_id == "DOC-01" and slot == "10:30") else 0
                            slot_rows.append((doc_id, slot_date, slot, is_booked))
                conn.executemany(
                    "INSERT INTO doctor_slots (doctor_id, slot_date, time_slot, is_booked) VALUES (?, ?, ?, ?)",
                    slot_rows,
                )
                # Insert matching demo appointment for that pre-booked slot
                tomorrow = (today + timedelta(days=1)).isoformat()
                conn.execute(
                    """
                    INSERT INTO appointments (
                        booking_id, patient_name, patient_phone, doctor_id, doctor_name,
                        date, time_slot, reason, status, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'confirmed', ?)
                    """,
                    (
                        "APT-SEED01",
                        "Meera Kapoor",
                        "555-0142",
                        "DOC-01",
                        "Dr. Ananya Sharma",
                        tomorrow,
                        "10:30",
                        "Annual health checkup",
                        datetime.now().isoformat(timespec="seconds"),
                    ),
                )

            flower_count = conn.execute("SELECT COUNT(*) FROM flowers").fetchone()[0]
            if flower_count == 0:
                conn.executemany(
                    "INSERT INTO flowers (id, name, description, unit_price, stock) VALUES (?, ?, ?, ?, ?)",
                    SEED_FLOWERS,
                )

    # --- Clinic Read/Write ---

    def list_doctors(self, specialty: str | None = None) -> list[dict[str, Any]]:
        with self._connect() as conn:
            if specialty:
                rows = conn.execute(
                    "SELECT * FROM doctors WHERE LOWER(specialty) LIKE ? OR LOWER(name) LIKE ? ORDER BY id",
                    (f"%{specialty.lower()}%", f"%{specialty.lower()}%"),
                ).fetchall()
            else:
                rows = conn.execute("SELECT * FROM doctors ORDER BY id").fetchall()
            return [dict(r) for r in rows]

    def find_doctor(self, query: str) -> dict[str, Any] | None:
        q = query.strip().lower()
        if not q:
            return None
        with self._connect() as conn:
            rows = conn.execute("SELECT * FROM doctors").fetchall()
            for row in rows:
                d = dict(row)
                if q == d["id"].lower() or q in d["name"].lower() or q in d["specialty"].lower():
                    return d
            # Token match fallback (e.g. "sharma", "skin" -> dermatologist)
            specialty_aliases = {
                "skin": "dermatologist",
                "rash": "dermatologist",
                "acne": "dermatologist",
                "child": "pediatrician",
                "kid": "pediatrician",
                "heart": "cardiologist",
                "chest": "cardiologist",
                "gp": "general physician",
                "general": "general physician",
                "fever": "general physician",
            }
            for alias, spec in specialty_aliases.items():
                if alias in q:
                    for row in rows:
                        if spec in row["specialty"].lower():
                            return dict(row)
            for token in q.replace(".", " ").split():
                if len(token) < 3 or token in {"dr", "doctor"}:
                    continue
                for row in rows:
                    if token in row["name"].lower() or token in row["specialty"].lower():
                        return dict(row)
        return None

    def get_available_slots(
        self, doctor_query: str | None = None, slot_date: str | None = None
    ) -> list[dict[str, Any]]:
        target_doc_id: str | None = None
        if doctor_query:
            doc = self.find_doctor(doctor_query)
            if not doc:
                return []
            target_doc_id = doc["id"]

        query = """
            SELECT ds.doctor_id, d.name AS doctor_name, d.specialty, ds.slot_date, ds.time_slot
            FROM doctor_slots ds
            JOIN doctors d ON d.id = ds.doctor_id
            WHERE ds.is_booked = 0
        """
        params: list[Any] = []
        if target_doc_id:
            query += " AND ds.doctor_id = ?"
            params.append(target_doc_id)
        if slot_date:
            query += " AND ds.slot_date = ?"
            params.append(slot_date)
        query += " ORDER BY ds.slot_date, ds.doctor_id, ds.time_slot"

        with self._connect() as conn:
            rows = conn.execute(query, params).fetchall()
            return [dict(r) for r in rows]

    def book_appointment(
        self,
        patient_name: str,
        patient_phone: str,
        doctor_query: str,
        slot_date: str,
        time_slot: str,
        reason: str,
    ) -> dict[str, Any]:
        doctor = self.find_doctor(doctor_query)
        if not doctor:
            return {
                "ok": False,
                "error": f"Doctor or specialty '{doctor_query}' was not found.",
                "available_doctors": self.list_doctors(),
            }

        with self._connect() as conn:
            slot_row = conn.execute(
                """
                SELECT id, is_booked FROM doctor_slots
                WHERE doctor_id = ? AND slot_date = ? AND time_slot = ?
                """,
                (doctor["id"], slot_date, time_slot),
            ).fetchone()

            if slot_row is None:
                open_slots = self.get_available_slots(doctor["id"], slot_date)
                return {
                    "ok": False,
                    "error": (
                        f"No schedule slot exists for {doctor['name']} on {slot_date} at {time_slot}."
                    ),
                    "suggested_slots": open_slots[:6],
                }

            if slot_row["is_booked"] == 1:
                open_slots = self.get_available_slots(doctor["id"], slot_date)
                return {
                    "ok": False,
                    "error": (
                        f"Slot conflict: {doctor['name']} at {time_slot} on {slot_date} is already booked."
                    ),
                    "suggested_slots": open_slots[:6],
                }

            booking_id = f"APT-{uuid.uuid4().hex[:6].upper()}"
            created_at = datetime.now().isoformat(timespec="seconds")
            conn.execute("UPDATE doctor_slots SET is_booked = 1 WHERE id = ?", (slot_row["id"],))
            conn.execute(
                """
                INSERT INTO appointments (
                    booking_id, patient_name, patient_phone, doctor_id, doctor_name,
                    date, time_slot, reason, status, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'confirmed', ?)
                """,
                (
                    booking_id,
                    patient_name.strip(),
                    patient_phone.strip(),
                    doctor["id"],
                    doctor["name"],
                    slot_date,
                    time_slot,
                    reason.strip(),
                    created_at,
                ),
            )
            saved = conn.execute(
                "SELECT * FROM appointments WHERE booking_id = ?", (booking_id,)
            ).fetchone()
            return {"ok": True, "appointment": dict(saved)}

    def get_appointment(self, booking_id: str) -> dict[str, Any] | None:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT * FROM appointments WHERE UPPER(booking_id) = ?",
                (booking_id.strip().upper(),),
            ).fetchone()
            return dict(row) if row else None

    def list_appointments(self, patient_name: str | None = None) -> list[dict[str, Any]]:
        with self._connect() as conn:
            if patient_name:
                rows = conn.execute(
                    "SELECT * FROM appointments WHERE LOWER(patient_name) LIKE ? ORDER BY created_at DESC",
                    (f"%{patient_name.lower()}%",),
                ).fetchall()
            else:
                rows = conn.execute("SELECT * FROM appointments ORDER BY created_at DESC").fetchall()
            return [dict(r) for r in rows]

    def cancel_appointment(self, booking_id: str) -> dict[str, Any]:
        with self._connect() as conn:
            appt = conn.execute(
                "SELECT * FROM appointments WHERE UPPER(booking_id) = ?",
                (booking_id.strip().upper(),),
            ).fetchone()
            if not appt:
                return {"ok": False, "error": f"Appointment '{booking_id}' not found."}
            if appt["status"] == "cancelled":
                return {"ok": False, "error": f"Appointment '{booking_id}' is already cancelled."}
            conn.execute(
                "UPDATE appointments SET status = 'cancelled' WHERE booking_id = ?",
                (appt["booking_id"],),
            )
            conn.execute(
                "UPDATE doctor_slots SET is_booked = 0 WHERE doctor_id = ? AND slot_date = ? AND time_slot = ?",
                (appt["doctor_id"], appt["date"], appt["time_slot"]),
            )
            return {"ok": True, "cancelled_booking_id": appt["booking_id"]}

    # --- Florist Read/Write ---

    def list_flowers(self, query: str | None = None) -> list[dict[str, Any]]:
        with self._connect() as conn:
            if query:
                rows = conn.execute(
                    "SELECT * FROM flowers WHERE LOWER(name) LIKE ? OR LOWER(description) LIKE ? ORDER BY id",
                    (f"%{query.lower()}%", f"%{query.lower()}%"),
                ).fetchall()
            else:
                rows = conn.execute("SELECT * FROM flowers ORDER BY id").fetchall()
            return [dict(r) for r in rows]

    def find_flower(self, query: str) -> dict[str, Any] | None:
        q = query.strip().lower()
        if not q:
            return None
        with self._connect() as conn:
            rows = conn.execute("SELECT * FROM flowers").fetchall()
            for row in rows:
                f = dict(row)
                if q == f["id"].lower() or q in f["name"].lower():
                    return f
            for token in q.split():
                if len(token) < 3 or token in {"bouquet", "flower", "flowers", "bunch", "bundle"}:
                    continue
                for row in rows:
                    if token in row["name"].lower() or token in row["description"].lower():
                        return dict(row)
        return None

    def check_inventory(self, flower_query: str, requested_qty: int = 1) -> dict[str, Any]:
        flower = self.find_flower(flower_query)
        if not flower:
            return {
                "ok": False,
                "error": f"Flower item '{flower_query}' is not in our catalog.",
                "catalog": self.list_flowers(),
            }
        available = flower["stock"]
        return {
            "ok": available >= requested_qty,
            "flower": flower,
            "requested_quantity": requested_qty,
            "available_stock": available,
            "error": (
                None
                if available >= requested_qty
                else f"Insufficient stock for {flower['name']}: requested {requested_qty}, only {available} available."
            ),
        }

    def create_flower_order(
        self,
        customer_name: str,
        customer_phone: str,
        flower_query: str,
        quantity: int,
        delivery_date: str,
        delivery_address: str,
        card_message: str = "",
    ) -> dict[str, Any]:
        flower = self.find_flower(flower_query)
        if not flower:
            return {
                "ok": False,
                "error": f"Flower item '{flower_query}' was not found in catalog.",
                "catalog": self.list_flowers(),
            }
        if quantity <= 0:
            return {"ok": False, "error": "Quantity must be at least 1."}

        with self._connect() as conn:
            current = conn.execute(
                "SELECT * FROM flowers WHERE id = ?", (flower["id"],)
            ).fetchone()
            if current["stock"] < quantity:
                return {
                    "ok": False,
                    "error": (
                        f"Insufficient stock for {current['name']}: requested {quantity}, "
                        f"but only {current['stock']} left in stock."
                    ),
                    "available_stock": current["stock"],
                    "catalog": self.list_flowers(),
                }

            order_id = f"FLW-{uuid.uuid4().hex[:6].upper()}"
            unit_price = float(current["unit_price"])
            total_price = round(unit_price * quantity, 2)
            created_at = datetime.now().isoformat(timespec="seconds")

            conn.execute(
                "UPDATE flowers SET stock = stock - ? WHERE id = ?",
                (quantity, current["id"]),
            )
            conn.execute(
                """
                INSERT INTO flower_orders (
                    order_id, customer_name, customer_phone, flower_id, flower_name,
                    quantity, unit_price, total_price, delivery_date, delivery_address,
                    card_message, status, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'confirmed', ?)
                """,
                (
                    order_id,
                    customer_name.strip(),
                    customer_phone.strip(),
                    current["id"],
                    current["name"],
                    quantity,
                    unit_price,
                    total_price,
                    delivery_date,
                    delivery_address.strip(),
                    card_message.strip(),
                    created_at,
                ),
            )
            saved = conn.execute(
                "SELECT * FROM flower_orders WHERE order_id = ?", (order_id,)
            ).fetchone()
            return {
                "ok": True,
                "order": dict(saved),
                "remaining_stock": current["stock"] - quantity,
            }

    def get_flower_order(self, order_id: str) -> dict[str, Any] | None:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT * FROM flower_orders WHERE UPPER(order_id) = ?",
                (order_id.strip().upper(),),
            ).fetchone()
            return dict(row) if row else None

    def list_flower_orders(self, customer_name: str | None = None) -> list[dict[str, Any]]:
        with self._connect() as conn:
            if customer_name:
                rows = conn.execute(
                    "SELECT * FROM flower_orders WHERE LOWER(customer_name) LIKE ? ORDER BY created_at DESC",
                    (f"%{customer_name.lower()}%",),
                ).fetchall()
            else:
                rows = conn.execute("SELECT * FROM flower_orders ORDER BY created_at DESC").fetchall()
            return [dict(r) for r in rows]

    def cancel_flower_order(self, order_id: str) -> dict[str, Any]:
        with self._connect() as conn:
            order = conn.execute(
                "SELECT * FROM flower_orders WHERE UPPER(order_id) = ?",
                (order_id.strip().upper(),),
            ).fetchone()
            if not order:
                return {"ok": False, "error": f"Order '{order_id}' not found."}
            if order["status"] == "cancelled":
                return {"ok": False, "error": f"Order '{order_id}' is already cancelled."}
            conn.execute(
                "UPDATE flower_orders SET status = 'cancelled' WHERE order_id = ?",
                (order["order_id"],),
            )
            conn.execute(
                "UPDATE flowers SET stock = stock + ? WHERE id = ?",
                (order["quantity"], order["flower_id"]),
            )
            return {"ok": True, "cancelled_order_id": order["order_id"]}

    def snapshot(self) -> dict[str, Any]:
        """Return full database snapshot for the live UI inspector."""
        return {
            "doctors": self.list_doctors(),
            "available_slots": self.get_available_slots(),
            "appointments": self.list_appointments(),
            "flowers": self.list_flowers(),
            "flower_orders": self.list_flower_orders(),
        }
