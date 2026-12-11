"""Data access layer: the only module that queries the database for the booking flow."""

from datetime import date, datetime, time, timedelta

from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import joinedload

from backend import models
from backend.db import get_session
from backend.schemas import (
    Appointment,
    BookingRequest,
    Doctor,
    Slot,
    Specialty,
    SpecialtySuggestion,
)


class SlotUnavailableError(Exception):
    """The slot does not exist, is already booked, or is in the past."""


def list_specialties() -> list[Specialty]:
    with get_session() as session:
        rows = session.scalars(select(models.Specialty).order_by(models.Specialty.name))
        return [Specialty.model_validate(r, from_attributes=True) for r in rows]


def suggest_specialties(symptoms: str) -> list[SpecialtySuggestion]:
    """Keyword match free-text symptoms against each specialty, best match first."""
    text = symptoms.lower()
    suggestions = []
    with get_session() as session:
        for row in session.scalars(select(models.Specialty)):
            keywords = [k.strip() for k in row.keywords.split(",") if k.strip()]
            matched = [k for k in keywords if k in text]
            if matched or row.name.lower() in text:
                suggestions.append(
                    SpecialtySuggestion(
                        specialty=Specialty.model_validate(row, from_attributes=True),
                        matched_keywords=matched,
                    )
                )
    return sorted(suggestions, key=lambda s: len(s.matched_keywords), reverse=True)


def list_doctors(specialty: str | None = None) -> list[Doctor]:
    query = (
        select(models.Doctor)
        .join(models.Doctor.specialty)
        .options(joinedload(models.Doctor.specialty))
        .order_by(models.Doctor.name)
    )
    if specialty:
        query = query.where(func.lower(models.Specialty.name) == specialty.lower())
    with get_session() as session:
        return [
            Doctor(
                id=d.id,
                name=d.name,
                specialty=d.specialty.name,
                experience_years=d.experience_years,
            )
            for d in session.scalars(query)
        ]


def list_available_slots(doctor_id: int, day: date | None = None) -> list[Slot]:
    """Future, unbooked slots for a doctor; optionally limited to one day."""
    query = select(models.Slot).where(
        models.Slot.doctor_id == doctor_id,
        models.Slot.is_booked.is_(False),
        models.Slot.start_time > datetime.now(),
    )
    if day:
        start = datetime.combine(day, time.min)
        query = query.where(
            models.Slot.start_time >= start,
            models.Slot.start_time < start + timedelta(days=1),
        )
    with get_session() as session:
        rows = session.scalars(query.order_by(models.Slot.start_time))
        return [Slot.model_validate(r, from_attributes=True) for r in rows]


def book_slot(request: BookingRequest) -> Appointment:
    """Atomically claim a slot and create the appointment.

    The conditional UPDATE means two concurrent requests for the same slot can't
    both succeed; the unique constraint on appointments.slot_id is a second guard.
    """
    with get_session() as session:
        claimed = session.execute(
            update(models.Slot)
            .where(
                models.Slot.id == request.slot_id,
                models.Slot.is_booked.is_(False),
                models.Slot.start_time > datetime.now(),
            )
            .values(is_booked=True)
        ).rowcount
        if claimed == 0:
            raise SlotUnavailableError(
                f"Slot {request.slot_id} is not available. Please pick another slot."
            )
        appointment = models.Appointment(
            slot_id=request.slot_id,
            patient_name=request.patient_name.strip(),
            patient_phone=request.patient_phone,
            reason=request.reason,
        )
        session.add(appointment)
        try:
            session.flush()
        except IntegrityError as exc:
            raise SlotUnavailableError(f"Slot {request.slot_id} was just booked.") from exc
        return _to_schema(_load_appointment(session, appointment.id))


def list_appointments(patient_phone: str) -> list[Appointment]:
    with get_session() as session:
        rows = session.scalars(
            _appointment_query()
            .where(models.Appointment.patient_phone == patient_phone)
            .order_by(models.Slot.start_time)
        )
        return [_to_schema(a) for a in rows]


def _appointment_query():
    return (
        select(models.Appointment)
        .join(models.Appointment.slot)
        .options(
            joinedload(models.Appointment.slot)
            .joinedload(models.Slot.doctor)
            .joinedload(models.Doctor.specialty)
        )
    )


def _load_appointment(session, appointment_id: int) -> models.Appointment:
    return session.scalars(
        _appointment_query().where(models.Appointment.id == appointment_id)
    ).one()


def _to_schema(a: models.Appointment) -> Appointment:
    return Appointment(
        id=a.id,
        slot_id=a.slot_id,
        doctor_name=a.slot.doctor.name,
        specialty=a.slot.doctor.specialty.name,
        start_time=a.slot.start_time,
        patient_name=a.patient_name,
        patient_phone=a.patient_phone,
        reason=a.reason,
    )
