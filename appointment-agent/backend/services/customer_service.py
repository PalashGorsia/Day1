"""Customer (patient) records."""
from __future__ import annotations

import sqlite3
from typing import Optional

from database.connection import get_connection
from models.schemas import CustomerDetails, normalize_phone


def find_by_phone(contact_number: str) -> Optional[dict]:
    phone = normalize_phone(contact_number)
    with get_connection() as conn:
        row = conn.execute("SELECT * FROM customers WHERE contact_number=?", (phone,)).fetchone()
        if not row:
            return None
        customer = dict(row)
        bookings = conn.execute(
            """SELECT a.id AS booking_id, a.business_id, s.name AS service, p.name AS provider,
                      a.appointment_date AS date, a.appointment_time AS time, a.status
               FROM appointments a JOIN services s ON s.id=a.service_id JOIN providers p ON p.id=a.provider_id
               WHERE a.customer_id=? ORDER BY a.appointment_date, a.appointment_time""",
            (customer["id"],)).fetchall()
    customer["bookings"] = [dict(b) for b in bookings]
    return customer


def register(details: CustomerDetails) -> tuple[dict, bool]:
    """Returns (customer, created). Idempotent on contact number."""
    existing = find_by_phone(details.contact_number)
    if existing:
        return existing, False
    try:
        with get_connection(write=True) as conn:
            cur = conn.execute("INSERT INTO customers(name, contact_number, email) VALUES (?,?,?)",
                               (details.name, details.contact_number, details.email))
            new_id = cur.lastrowid
    except sqlite3.IntegrityError:
        return find_by_phone(details.contact_number), False  # raced with another insert
    with get_connection() as conn:
        row = dict(conn.execute("SELECT * FROM customers WHERE id=?", (new_id,)).fetchone())
    row["bookings"] = []
    return row, True


def get_by_id(customer_id: int) -> Optional[dict]:
    with get_connection() as conn:
        row = conn.execute("SELECT * FROM customers WHERE id=?", (customer_id,)).fetchone()
    return dict(row) if row else None
