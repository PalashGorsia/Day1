"""Engine/session setup, schema creation and seed data.

Works with any SQLAlchemy URL: SQLite for quick local runs, Postgres in Docker.
"""

from contextlib import contextmanager
from datetime import date, datetime, time, timedelta
from typing import Iterator

from sqlalchemy import create_engine, select
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session, sessionmaker

from backend.config import get_settings
from backend.models import Base, Doctor, Slot, Specialty

SEED_SPECIALTIES = [
    {
        "name": "Dermatology",
        "description": "Skin, hair and nail conditions.",
        "keywords": (
            "skin,rash,acne,pimple,eczema,psoriasis,itch,itching,itchy,mole,wart,"
            "hair loss,hair fall,dandruff,nail,pigmentation,dark spots,hives,allergy,"
            "fungal,ringworm,sunburn,dry skin,oily skin,blister,scar"
        ),
    },
]

SEED_DOCTORS = [
    {"name": "Dr. Ananya Mehta", "specialty": "Dermatology", "experience_years": 12,
     "start_hour": 10, "end_hour": 13, "slot_minutes": 30},
    {"name": "Dr. Rohan Kapoor", "specialty": "Dermatology", "experience_years": 8,
     "start_hour": 11, "end_hour": 15, "slot_minutes": 30},
]


def _build_engine():
    url = make_url(get_settings().database_url)
    connect_args = {}
    if url.get_backend_name() == "sqlite":
        connect_args["check_same_thread"] = False
        if url.database:
            from pathlib import Path

            Path(url.database).parent.mkdir(parents=True, exist_ok=True)
    return create_engine(url, connect_args=connect_args, pool_pre_ping=True)


engine = _build_engine()
SessionLocal = sessionmaker(bind=engine, expire_on_commit=False)


@contextmanager
def get_session() -> Iterator[Session]:
    """Yield a session that commits on success and rolls back on error."""
    session = SessionLocal()
    try:
        yield session
        session.commit()
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()


def init_db() -> None:
    """Create tables, seed reference data and roll the slot calendar forward."""
    Base.metadata.create_all(engine)
    with get_session() as session:
        _seed_reference_data(session)
        _generate_slots(session, days_ahead=get_settings().slot_days_ahead)


def _seed_reference_data(session: Session) -> None:
    existing = set(session.scalars(select(Specialty.name)))
    for data in SEED_SPECIALTIES:
        if data["name"] not in existing:
            session.add(Specialty(**data))
    session.flush()

    specialty_ids = dict(session.execute(select(Specialty.name, Specialty.id)).all())
    existing = set(session.scalars(select(Doctor.name)))
    for data in SEED_DOCTORS:
        if data["name"] not in existing:
            fields = {k: v for k, v in data.items() if k != "specialty"}
            session.add(Doctor(specialty_id=specialty_ids[data["specialty"]], **fields))
    session.flush()


def _generate_slots(session: Session, days_ahead: int) -> None:
    """Create missing slots for the next `days_ahead` days (clinic closed Sundays)."""
    today = date.today()
    window_start = datetime.combine(today, time.min)
    existing = set(
        session.execute(
            select(Slot.doctor_id, Slot.start_time).where(Slot.start_time >= window_start)
        ).tuples()
    )

    for doctor in session.scalars(select(Doctor)):
        for offset in range(days_ahead):
            day = today + timedelta(days=offset)
            if day.weekday() == 6:
                continue
            current = datetime.combine(day, time(doctor.start_hour))
            end = datetime.combine(day, time(doctor.end_hour))
            while current < end:
                if (doctor.id, current) not in existing:
                    session.add(Slot(doctor_id=doctor.id, start_time=current))
                current += timedelta(minutes=doctor.slot_minutes)
