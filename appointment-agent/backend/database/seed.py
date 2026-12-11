"""Seed realistic, fictional demonstration data.

Run:  python -m database.seed            (seed if empty)
      python -m database.seed --reset    (wipe and re-seed)
"""
from __future__ import annotations

import argparse
import logging
from datetime import date, timedelta
from pathlib import Path

from config.business_profiles import load_profile
from config.settings import get_settings
from database.connection import get_connection, init_db
from services.time_utils import hhmm_to_minutes, minutes_to_hhmm, today_local

log = logging.getLogger(__name__)

SERVICES = [
    # id, business, name, category, description, duration, price
    ("svc-general", "clinic", "General Physician Consultation", "General Physician",
     "Check-ups, fever, infections and general health concerns.", 30, 500),
    ("svc-cardiology", "clinic", "Cardiology Consultation", "Cardiologist",
     "Heart health, chest pain, blood pressure and ECG review.", 30, 1200),
    ("svc-dermatology", "clinic", "Dermatology Consultation", "Dermatologist",
     "Skin, hair and nail conditions.", 30, 900),
    ("svc-dental", "clinic", "Dental Check-up", "Dentist",
     "Dental examination, cleaning advice and treatment planning.", 45, 700),
    ("svc-wedding", "florist", "Wedding Decoration Consultation", "Wedding Decoration",
     "Plan floral decor for ceremony, mandap, stage and reception.", 60, 0),
    ("svc-arrangement", "florist", "Flower Arrangement Consultation", "Flower Arrangement",
     "Table centrepieces, home and office arrangements.", 30, 0),
    ("svc-event", "florist", "Event Decoration Consultation", "Event Decoration",
     "Birthdays, corporate events, anniversaries and parties.", 45, 0),
    ("svc-bouquet", "florist", "Custom Bouquet Consultation", "Custom Bouquet",
     "Design a bespoke bouquet for any occasion.", 30, 0),
]

PROVIDERS = [
    # id, business, name, title, specialty, bio, [service ids]
    ("doc-iyer", "clinic", "Dr. Meera Iyer", "MBBS, MD (Internal Medicine)", "General Physician",
     "15 years in family medicine.", ["svc-general"]),
    ("doc-mehta", "clinic", "Dr. Arjun Mehta", "MD, DM (Cardiology)", "Cardiologist",
     "Interventional cardiologist, preventive heart care.", ["svc-cardiology"]),
    ("doc-bose", "clinic", "Dr. Nisha Bose", "MD, DM (Cardiology)", "Cardiologist",
     "Specialist in hypertension and cardiac rehabilitation.", ["svc-cardiology"]),
    ("doc-kapoor", "clinic", "Dr. Sana Kapoor", "MD (Dermatology)", "Dermatologist",
     "Clinical and cosmetic dermatology.", ["svc-dermatology"]),
    ("doc-nair", "clinic", "Dr. Vikram Nair", "BDS, MDS", "Dentist",
     "Restorative dentistry and orthodontics.", ["svc-dental"]),
    ("flo-fernandes", "florist", "Lila Fernandes", "Senior Floral Designer", "Weddings & Events",
     "Designed decor for 300+ weddings.", ["svc-wedding", "svc-event", "svc-arrangement"]),
    ("flo-kumar", "florist", "Aarav Kumar", "Floral Stylist", "Arrangements & Bouquets",
     "Contemporary arrangements and hand-tied bouquets.", ["svc-arrangement", "svc-bouquet", "svc-event"]),
]

# weekday 0=Mon..6=Sun -> list of (start, end, slot_minutes)
SCHEDULES = {
    "doc-iyer":   {d: [("09:00", "13:00", 30), ("14:00", "17:00", 30)] for d in range(0, 5)} | {5: [("09:00", "13:00", 30)]},
    "doc-mehta":  {d: [("10:00", "13:00", 30), ("14:00", "17:00", 30)] for d in range(0, 5)} | {5: [("10:00", "13:00", 30)]},
    "doc-bose":   {d: [("14:00", "17:00", 30)] for d in (0, 2, 4)} | {5: [("09:00", "12:00", 30)]},
    "doc-kapoor": {d: [("09:30", "13:00", 30), ("14:00", "16:30", 30)] for d in range(0, 6)},
    "doc-nair":   {d: [("09:00", "13:00", 15), ("14:00", "17:00", 15)] for d in range(0, 5)},
    "flo-fernandes": {d: [("09:00", "13:00", 30), ("14:00", "18:00", 30)] for d in range(1, 7)},
    "flo-kumar":     {d: [("10:00", "13:00", 30), ("14:00", "18:00", 30)] for d in range(1, 7)},
}

CUSTOMERS = [
    ("Priya Sharma", "9876543210", "priya.sharma@example.com"),
    ("Rahul Verma", "9123456780", "rahul.verma@example.com"),
    ("Ananya Gupta", "9988776655", "ananya.gupta@example.com"),
]


def _next_weekday(start: date, weekday: int) -> date:
    days = (weekday - start.weekday()) % 7 or 7
    return start + timedelta(days=days)


def _demo_appointments(today: date) -> list[tuple]:
    """Existing bookings, relative to today, so demos always have data."""
    tomorrow = today + timedelta(days=1)
    in3 = today + timedelta(days=3)
    while in3.weekday() >= 5:
        in3 += timedelta(days=1)
    next_sat = _next_weekday(today, 5)
    # id, business, service, customer phone, provider, date, time, duration, ctype, notes
    rows = [
        ("BK-DEMO01", "clinic", "svc-dermatology", "9123456780", "doc-kapoor", in3, "11:00", 30, "in-person", "Skin rash follow-up"),
        ("BK-DEMO02", "florist", "svc-bouquet", "9988776655", "flo-kumar", next_sat, "15:00", 30, "in-studio", "Anniversary bouquet"),
    ]
    # Make tomorrow afternoon at the cardiology clinic busy so "unavailable slot" demos are realistic.
    if tomorrow.weekday() < 5:
        rows += [
            ("BK-DEMO03", "clinic", "svc-cardiology", "9988776655", "doc-mehta", tomorrow, "15:00", 30, "in-person", "BP review"),
            ("BK-DEMO04", "clinic", "svc-cardiology", "9123456780", "doc-mehta", tomorrow, "15:30", 30, "in-person", "ECG review"),
        ]
    return rows


def seed(reset: bool = False) -> None:
    settings = get_settings()
    if reset:
        for p in (settings.database_path, settings.checkpoint_db_path):
            for suffix in ("", "-wal", "-shm"):
                Path(p + suffix).unlink(missing_ok=True)
    init_db()
    with get_connection(write=True) as conn:
        if conn.execute("SELECT COUNT(*) FROM businesses").fetchone()[0]:
            log.info("database already seeded")
            return
        for btype in ("clinic", "florist"):
            prof = load_profile(btype)
            conn.execute("INSERT INTO businesses(id,name,description,timezone) VALUES (?,?,?,?)",
                         (btype, prof["display_name"], prof["tagline"], prof["timezone"]))
        conn.executemany(
            "INSERT INTO services(id,business_id,name,category,description,duration_minutes,price) VALUES (?,?,?,?,?,?,?)",
            SERVICES)
        for pid, biz, name, title, spec, bio, svc_ids in PROVIDERS:
            conn.execute("INSERT INTO providers(id,business_id,name,title,specialty,bio) VALUES (?,?,?,?,?,?)",
                         (pid, biz, name, title, spec, bio))
            conn.executemany("INSERT INTO provider_services(provider_id,service_id) VALUES (?,?)",
                             [(pid, s) for s in svc_ids])
        for pid, days in SCHEDULES.items():
            for weekday, windows in days.items():
                for start, end, slot in windows:
                    conn.execute(
                        "INSERT INTO availability(provider_id,weekday,start_time,end_time,slot_minutes) VALUES (?,?,?,?,?)",
                        (pid, weekday, start, end, slot))
        conn.executemany("INSERT INTO customers(name,contact_number,email) VALUES (?,?,?)", CUSTOMERS)

        tz = settings.app_timezone
        for bid, biz, svc, phone, prov, d, t, dur, ctype, notes in _demo_appointments(today_local(tz)):
            cust_id = conn.execute("SELECT id FROM customers WHERE contact_number=?", (phone,)).fetchone()[0]
            start = hhmm_to_minutes(t)
            conn.execute(
                """INSERT INTO appointments(id,business_id,service_id,customer_id,provider_id,appointment_date,
                   appointment_time,start_minute,end_minute,timezone,consultation_type,notes,status)
                   VALUES (?,?,?,?,?,?,?,?,?,?,?,?, 'confirmed')""",
                (bid, biz, svc, cust_id, prov, d.isoformat(), minutes_to_hhmm(start), start, start + dur, tz, ctype, notes))
    log.info("database seeded", extra={"path": settings.database_path})


def ensure_seeded() -> None:
    seed(reset=False)


if __name__ == "__main__":
    from config.logging_config import configure_logging

    configure_logging(json_logs=False)
    parser = argparse.ArgumentParser()
    parser.add_argument("--reset", action="store_true", help="delete the database and re-seed")
    seed(reset=parser.parse_args().reset)
    print("Seeded", get_settings().database_path)
