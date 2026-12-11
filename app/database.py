import os
import sqlite3
from contextlib import contextmanager
from typing import Iterator

from app.config import settings


DEFAULT_DOCTORS = [
    ("Dr. Sarah Jenkins", "General Practice", "Mon, Tue, Wed, Thu, Fri"),
    ("Dr. Marcus Vance", "Dermatology", "Mon, Wed, Fri"),
    ("Dr. Priya Nair", "Pediatrics", "Tue, Thu, Sat"),
    ("Dr. Elena Rostova", "Dentistry", "Mon, Tue, Thu, Fri"),
]

DEFAULT_FLOWERS = [
    ("Crimson Rose Bouquet", "Bouquet", 45.00, "12 hand-tied long-stem red roses with eucalyptus", 1),
    ("Sunny Sunflower Bunch", "Bouquet", 32.00, "Bright seasonal sunflowers wrapped in kraft paper", 1),
    ("Pastel Peony Arrangement", "Arrangement", 58.00, "Soft pink and cream peonies in a glass vase", 1),
    ("White Orchid Planter", "Plant", 65.00, "Double-stem white phalaenopsis orchid in ceramic pot", 1),
    ("Spring Meadow Mix", "Bouquet", 38.00, "Wildflowers, daisies, and lavender stems", 1),
]


def _ensure_parent_dir(db_path: str) -> None:
    if db_path == ":memory:":
        return
    parent = os.path.dirname(db_path)
    if parent:
        os.makedirs(parent, exist_ok=True)


@contextmanager
def get_connection(db_path: str | None = None) -> Iterator[sqlite3.Connection]:
    """Yield a SQLite connection with row_factory configured."""
    target = db_path or settings.db_path
    _ensure_parent_dir(target)
    conn = sqlite3.connect(target, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db(db_path: str | None = None) -> None:
    """Create tables and seed initial Clinic doctors and Flourished catalog."""
    with get_connection(db_path) as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS clinic_doctors (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL UNIQUE,
                specialty TEXT NOT NULL,
                available_days TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS clinic_appointments (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                booking_ref TEXT NOT NULL UNIQUE,
                patient_name TEXT NOT NULL,
                patient_phone TEXT NOT NULL DEFAULT '',
                doctor_name TEXT NOT NULL,
                specialty TEXT NOT NULL DEFAULT '',
                appointment_date TEXT NOT NULL,
                appointment_time TEXT NOT NULL,
                reason TEXT NOT NULL DEFAULT 'General Consultation',
                status TEXT NOT NULL DEFAULT 'confirmed',
                created_at TEXT NOT NULL DEFAULT (datetime('now'))
            );

            CREATE TABLE IF NOT EXISTS flower_catalog (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL UNIQUE,
                category TEXT NOT NULL,
                price REAL NOT NULL,
                description TEXT NOT NULL,
                in_stock INTEGER NOT NULL DEFAULT 1
            );

            CREATE TABLE IF NOT EXISTS flower_orders (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                order_ref TEXT NOT NULL UNIQUE,
                customer_name TEXT NOT NULL,
                customer_phone TEXT NOT NULL DEFAULT '',
                delivery_address TEXT NOT NULL,
                delivery_date TEXT NOT NULL,
                item_name TEXT NOT NULL,
                quantity INTEGER NOT NULL DEFAULT 1,
                total_price REAL NOT NULL,
                gift_message TEXT NOT NULL DEFAULT '',
                status TEXT NOT NULL DEFAULT 'confirmed',
                created_at TEXT NOT NULL DEFAULT (datetime('now'))
            );
            """
        )

        for name, specialty, days in DEFAULT_DOCTORS:
            conn.execute(
                "INSERT OR IGNORE INTO clinic_doctors (name, specialty, available_days) VALUES (?, ?, ?)",
                (name, specialty, days),
            )

        for name, category, price, desc, in_stock in DEFAULT_FLOWERS:
            conn.execute(
                """
                INSERT OR IGNORE INTO flower_catalog (name, category, price, description, in_stock)
                VALUES (?, ?, ?, ?, ?)
                """,
                (name, category, price, desc, in_stock),
            )
