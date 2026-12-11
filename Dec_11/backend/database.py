"""SQLite database initialization, seeding, and low-level queries."""

import datetime
import sqlite3
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Dict, Iterator, List, Optional

import config

DELIVERY_WINDOWS = [
    "Morning (09:00-12:00)",
    "Afternoon (13:00-17:00)",
    "Evening (17:00-20:00)",
]

CLINIC_TIME_SLOTS = ["09:00", "10:00", "11:30", "14:00", "16:00"]


class DatabaseManager:
    """Manages SQLite schema, sample seed data, and thread-safe connections."""

    def __init__(self, db_path: Optional[Path] = None, schedule_days: int = 6):
        self.db_path = Path(db_path) if db_path else config.DEFAULT_DB_PATH
        self.schedule_days = schedule_days
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self.initialize_and_seed()

    @contextmanager
    def connect(self, immediate: bool = False) -> Iterator[sqlite3.Connection]:
        """Yield a SQLite connection with Row access and automatic commit/rollback."""
        conn = sqlite3.connect(str(self.db_path), timeout=10.0, isolation_level=None)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON;")
        try:
            if immediate:
                conn.execute("BEGIN IMMEDIATE;")
            else:
                conn.execute("BEGIN;")
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def initialize_and_seed(self, force_reseed: bool = False) -> None:
        """Create schema tables and populate seed records if empty or reset requested."""
        with self.connect(immediate=True) as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS doctors (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    name TEXT NOT NULL UNIQUE,
                    specialty TEXT NOT NULL,
                    consultation_fee REAL NOT NULL,
                    calendly_link TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS clinic_slots (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    doctor_id INTEGER NOT NULL,
                    slot_date TEXT NOT NULL,
                    slot_time TEXT NOT NULL,
                    is_booked INTEGER NOT NULL DEFAULT 0,
                    UNIQUE(doctor_id, slot_date, slot_time),
                    FOREIGN KEY(doctor_id) REFERENCES doctors(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS appointments (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    confirmation_code TEXT NOT NULL UNIQUE,
                    doctor_id INTEGER NOT NULL,
                    slot_id INTEGER NOT NULL,
                    slot_date TEXT NOT NULL,
                    slot_time TEXT NOT NULL,
                    patient_name TEXT NOT NULL,
                    patient_phone TEXT NOT NULL,
                    reason TEXT NOT NULL DEFAULT 'General Consultation',
                    status TEXT NOT NULL DEFAULT 'confirmed',
                    created_at TEXT NOT NULL,
                    FOREIGN KEY(doctor_id) REFERENCES doctors(id),
                    FOREIGN KEY(slot_id) REFERENCES clinic_slots(id)
                );

                CREATE TABLE IF NOT EXISTS flowers (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    name TEXT NOT NULL UNIQUE,
                    category TEXT NOT NULL,
                    color TEXT NOT NULL,
                    unit_price REAL NOT NULL,
                    stock_qty INTEGER NOT NULL CHECK(stock_qty >= 0),
                    description TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS delivery_slots (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    slot_date TEXT NOT NULL,
                    window TEXT NOT NULL,
                    capacity_remaining INTEGER NOT NULL CHECK(capacity_remaining >= 0),
                    UNIQUE(slot_date, window)
                );

                CREATE TABLE IF NOT EXISTS flower_orders (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    order_code TEXT NOT NULL UNIQUE,
                    flower_id INTEGER NOT NULL,
                    flower_name TEXT NOT NULL,
                    quantity INTEGER NOT NULL CHECK(quantity > 0),
                    unit_price REAL NOT NULL,
                    total_price REAL NOT NULL,
                    delivery_date TEXT NOT NULL,
                    delivery_window TEXT NOT NULL,
                    delivery_address TEXT NOT NULL,
                    customer_name TEXT NOT NULL,
                    customer_phone TEXT NOT NULL,
                    gift_note TEXT NOT NULL DEFAULT '',
                    status TEXT NOT NULL DEFAULT 'confirmed',
                    created_at TEXT NOT NULL,
                    FOREIGN KEY(flower_id) REFERENCES flowers(id)
                );
                """
            )

            if force_reseed:
                conn.executescript(
                    """
                    DELETE FROM appointments;
                    DELETE FROM clinic_slots;
                    DELETE FROM doctors;
                    DELETE FROM flower_orders;
                    DELETE FROM delivery_slots;
                    DELETE FROM flowers;
                    DELETE FROM sqlite_sequence;
                    """
                )

            doctor_count = conn.execute("SELECT COUNT(*) FROM doctors").fetchone()[0]
            if doctor_count == 0:
                self._seed_clinic(conn)

            flower_count = conn.execute("SELECT COUNT(*) FROM flowers").fetchone()[0]
            if flower_count == 0:
                self._seed_florist(conn)

            # Remove legacy demo seed bookings/orders if present so My Bookings shows real bookings only.
            seed_slots = conn.execute(
                "SELECT slot_id FROM appointments WHERE confirmation_code LIKE 'CLN-SEED-%'"
            ).fetchall()
            for r in seed_slots:
                conn.execute("UPDATE clinic_slots SET is_booked = 0 WHERE id = ?", (r["slot_id"],))
            conn.execute("DELETE FROM appointments WHERE confirmation_code LIKE 'CLN-SEED-%'")
            conn.execute("DELETE FROM flower_orders WHERE order_code LIKE 'FLR-SEED-%'")

    def _seed_clinic(self, conn: sqlite3.Connection) -> None:
        doctors = [
            (
                "Dr. Ananya Sharma",
                "General Physician",
                50.0,
                "https://calendly.com/careplus-clinic/dr-ananya-sharma",
            ),
            (
                "Dr. Rajesh Verma",
                "Dentist",
                80.0,
                "https://calendly.com/careplus-clinic/dr-rajesh-verma",
            ),
            (
                "Dr. Meera Nair",
                "Dermatologist",
                90.0,
                "https://calendly.com/careplus-clinic/dr-meera-nair",
            ),
            (
                "Dr. Vikram Patel",
                "Cardiologist",
                120.0,
                "https://calendly.com/careplus-clinic/dr-vikram-patel",
            ),
        ]
        conn.executemany(
            """
            INSERT INTO doctors (name, specialty, consultation_fee, calendly_link)
            VALUES (?, ?, ?, ?)
            """,
            doctors,
        )

        today = datetime.date.today()
        doc_rows = conn.execute("SELECT id, name FROM doctors ORDER BY id").fetchall()
        for doc in doc_rows:
            for offset in range(self.schedule_days):
                slot_date = (today + datetime.timedelta(days=offset)).isoformat()
                for slot_time in CLINIC_TIME_SLOTS:
                    conn.execute(
                        """
                        INSERT INTO clinic_slots (doctor_id, slot_date, slot_time, is_booked)
                        VALUES (?, ?, ?, 0)
                        """,
                        (doc["id"], slot_date, slot_time),
                    )

    def _seed_florist(self, conn: sqlite3.Connection) -> None:
        flowers = [
            (
                "Red Roses Bouquet",
                "Bouquet",
                "Red",
                35.0,
                15,
                "12 fresh long-stem red roses wrapped in artisan kraft paper.",
            ),
            (
                "White Lilies Bouquet",
                "Bouquet",
                "White",
                42.0,
                10,
                "Fragrant white Oriental lilies arranged with seasonal greenery.",
            ),
            (
                "Mixed Tulip Arrangement",
                "Arrangement",
                "Assorted",
                48.0,
                8,
                "Vibrant spring tulips presented in a clear glass vase.",
            ),
            (
                "Golden Sunflowers Bunch",
                "Bouquet",
                "Yellow",
                28.0,
                12,
                "Bright cheerful sunflowers paired with fresh eucalyptus.",
            ),
            (
                "Purple Orchid Pot",
                "Arrangement",
                "Purple",
                55.0,
                5,
                "Live blooming Phalaenopsis purple orchid in a ceramic planter.",
            ),
            (
                "Pink Carnations Bouquet",
                "Bouquet",
                "Pink",
                25.0,
                0,
                "Soft pink carnations (currently out of stock for restock).",
            ),
        ]
        conn.executemany(
            """
            INSERT INTO flowers (name, category, color, unit_price, stock_qty, description)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            flowers,
        )

        today = datetime.date.today()
        for offset in range(self.schedule_days):
            slot_date = (today + datetime.timedelta(days=offset)).isoformat()
            for idx, window in enumerate(DELIVERY_WINDOWS):
                capacity = 5 if idx < 2 else 4
                conn.execute(
                    """
                    INSERT INTO delivery_slots (slot_date, window, capacity_remaining)
                    VALUES (?, ?, ?)
                    """,
                    (slot_date, window, capacity),
                )

    def get_snapshot(self) -> Dict[str, Any]:
        """Return a summary snapshot of database tables for the Web UI Inspector."""
        with self.connect() as conn:
            doctors = [dict(r) for r in conn.execute("SELECT * FROM doctors ORDER BY id").fetchall()]
            appointments = [
                dict(r)
                for r in conn.execute(
                    """
                    SELECT a.*, d.name AS doctor_name, d.specialty
                    FROM appointments a
                    JOIN doctors d ON d.id = a.doctor_id
                    ORDER BY a.id DESC
                    """
                ).fetchall()
            ]
            flowers = [dict(r) for r in conn.execute("SELECT * FROM flowers ORDER BY id").fetchall()]
            orders = [
                dict(r)
                for r in conn.execute("SELECT * FROM flower_orders ORDER BY id DESC").fetchall()
            ]
            available_slot_count = conn.execute(
                "SELECT COUNT(*) FROM clinic_slots WHERE is_booked = 0 AND slot_date >= ?",
                (datetime.date.today().isoformat(),),
            ).fetchone()[0]
        return {
            "doctors": doctors,
            "appointments": appointments,
            "flowers": flowers,
            "flower_orders": orders,
            "available_clinic_slots_count": available_slot_count,
        }

    def get_all_tables(self) -> Dict[str, Any]:
        """Return raw SQLite tables (columns + rows) for visual DB inspection."""
        allowed = (
            "doctors",
            "clinic_slots",
            "appointments",
            "flowers",
            "delivery_slots",
            "flower_orders",
        )
        tables: List[Dict[str, Any]] = []
        with self.connect() as conn:
            for table_name in allowed:
                cur = conn.execute(f"SELECT * FROM {table_name} ORDER BY id")
                cols = [d[0] for d in cur.description] if cur.description else []
                rows = [dict(r) for r in cur.fetchall()]
                tables.append(
                    {
                        "name": table_name,
                        "row_count": len(rows),
                        "columns": cols,
                        "rows": rows,
                    }
                )
        return {"db_path": str(self.db_path), "tables": tables}

    def get_valid_clinic_dates(self) -> List[str]:
        today_str = datetime.date.today().isoformat()
        with self.connect() as conn:
            rows = conn.execute(
                """
                SELECT DISTINCT slot_date FROM clinic_slots
                WHERE slot_date >= ? AND is_booked = 0
                ORDER BY slot_date
                """,
                (today_str,),
            ).fetchall()
        return [r["slot_date"] for r in rows]

    def get_valid_delivery_dates(self) -> List[str]:
        today_str = datetime.date.today().isoformat()
        with self.connect() as conn:
            rows = conn.execute(
                """
                SELECT DISTINCT slot_date FROM delivery_slots
                WHERE slot_date >= ? AND capacity_remaining > 0
                ORDER BY slot_date
                """,
                (today_str,),
            ).fetchall()
        return [r["slot_date"] for r in rows]
