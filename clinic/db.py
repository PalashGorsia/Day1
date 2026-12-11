"""SQLite database for the clinic: patients, doctors, slots, appointments, catalog, orders."""
import sqlite3
from datetime import date, timedelta
from pathlib import Path

DB_PATH = Path(__file__).resolve().parent.parent / "clinic.db"


def get_conn() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


SCHEMA = """
CREATE TABLE IF NOT EXISTS patients (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    phone TEXT UNIQUE NOT NULL
);
CREATE TABLE IF NOT EXISTS doctors (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    specialty TEXT NOT NULL,
    fee INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS slots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    doctor_id INTEGER NOT NULL REFERENCES doctors(id),
    slot_date TEXT NOT NULL,
    slot_time TEXT NOT NULL,
    is_booked INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS appointments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    patient_id INTEGER NOT NULL REFERENCES patients(id),
    slot_id INTEGER NOT NULL REFERENCES slots(id),
    reason TEXT,
    status TEXT NOT NULL DEFAULT 'BOOKED',
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS catalog (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    category TEXT NOT NULL,          -- MEDICINE | LAB_TEST
    price INTEGER NOT NULL,
    stock INTEGER NOT NULL,
    needs_prescription INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    patient_id INTEGER NOT NULL REFERENCES patients(id),
    total INTEGER NOT NULL,
    delivery_type TEXT NOT NULL,     -- PICKUP | HOME_DELIVERY
    address TEXT,
    status TEXT NOT NULL DEFAULT 'PLACED',
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS order_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER NOT NULL REFERENCES orders(id),
    item_id INTEGER NOT NULL REFERENCES catalog(id),
    quantity INTEGER NOT NULL,
    price INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS escalations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    summary TEXT NOT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
"""


def init_db(reset: bool = False) -> None:
    if reset and DB_PATH.exists():
        DB_PATH.unlink()
    conn = get_conn()
    conn.executescript(SCHEMA)
    if conn.execute("SELECT COUNT(*) FROM doctors").fetchone()[0] == 0:
        _seed(conn)
    conn.commit()
    conn.close()


def _seed(conn: sqlite3.Connection) -> None:
    doctors = [
        ("Dr. Anita Sharma", "General Physician", 500),
        ("Dr. Rahul Verma", "Pediatrician", 700),
        ("Dr. Meera Iyer", "Dermatologist", 800),
        ("Dr. Arjun Rao", "Orthopedic", 900),
    ]
    conn.executemany("INSERT INTO doctors (name, specialty, fee) VALUES (?, ?, ?)", doctors)

    times = ["10:00", "10:30", "11:00", "11:30", "16:00", "16:30", "17:00"]
    today = date.today()
    for doctor_id in range(1, len(doctors) + 1):
        for d in range(1, 8):  # next 7 days
            day = today + timedelta(days=d)
            if day.weekday() == 6:  # closed Sunday
                continue
            for t in times:
                conn.execute(
                    "INSERT INTO slots (doctor_id, slot_date, slot_time) VALUES (?, ?, ?)",
                    (doctor_id, day.isoformat(), t),
                )

    catalog = [
        ("Paracetamol 500mg (strip of 10)", "MEDICINE", 30, 200, 0),
        ("Cetirizine 10mg (strip of 10)", "MEDICINE", 25, 150, 0),
        ("Vitamin D3 60K (4 caps)", "MEDICINE", 120, 80, 0),
        ("ORS Sachet", "MEDICINE", 20, 300, 0),
        ("Amoxicillin 500mg (strip of 10)", "MEDICINE", 90, 60, 1),
        ("Azithromycin 500mg (strip of 3)", "MEDICINE", 110, 40, 1),
        ("Complete Blood Count (CBC)", "LAB_TEST", 350, 999, 0),
        ("Thyroid Profile (T3, T4, TSH)", "LAB_TEST", 600, 999, 0),
        ("HbA1c (Diabetes)", "LAB_TEST", 450, 999, 0),
        ("Lipid Profile", "LAB_TEST", 550, 999, 0),
    ]
    conn.executemany(
        "INSERT INTO catalog (name, category, price, stock, needs_prescription) VALUES (?, ?, ?, ?, ?)",
        catalog,
    )
    conn.execute("INSERT INTO patients (name, phone) VALUES ('Demo Patient', '9999999999')")


if __name__ == "__main__":
    init_db(reset=True)
    print(f"Database created at {DB_PATH}")
