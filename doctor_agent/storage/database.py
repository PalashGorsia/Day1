"""SQLite connection and schema."""

import sqlite3

from .seed import seed_sample_doctors

SCHEMA = """
CREATE TABLE IF NOT EXISTS doctors (
    id             INTEGER PRIMARY KEY,
    name           TEXT NOT NULL,
    specialization TEXT NOT NULL,
    hospital       TEXT NOT NULL,
    fee            INTEGER NOT NULL
);

-- Weekly working hours. weekday: 0 = Monday ... 6 = Sunday.
CREATE TABLE IF NOT EXISTS schedules (
    doctor_id    INTEGER NOT NULL REFERENCES doctors(id),
    weekday      INTEGER NOT NULL CHECK (weekday BETWEEN 0 AND 6),
    start_time   TEXT NOT NULL,          -- 'HH:MM'
    end_time     TEXT NOT NULL,          -- 'HH:MM'
    slot_minutes INTEGER NOT NULL DEFAULT 30
);

CREATE TABLE IF NOT EXISTS appointments (
    id             INTEGER PRIMARY KEY,
    doctor_id      INTEGER NOT NULL REFERENCES doctors(id),
    start_at       TEXT NOT NULL,        -- 'YYYY-MM-DDTHH:MM' local time
    patient_name   TEXT NOT NULL,
    patient_email  TEXT NOT NULL,
    patient_phone  TEXT,
    reason         TEXT,
    status         TEXT NOT NULL DEFAULT 'booked' CHECK (status IN ('booked', 'cancelled')),
    reminder_sent  INTEGER NOT NULL DEFAULT 0,
    created_at     TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- A doctor can only have one active booking per slot.
CREATE UNIQUE INDEX IF NOT EXISTS one_booking_per_slot
    ON appointments (doctor_id, start_at) WHERE status = 'booked';
"""


def connect(path: str) -> sqlite3.Connection:
    """Open the database, creating tables and sample doctors on first use."""
    conn = sqlite3.connect(path)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.executescript(SCHEMA)
    if conn.execute("SELECT COUNT(*) FROM doctors").fetchone()[0] == 0:
        seed_sample_doctors(conn)
    return conn
