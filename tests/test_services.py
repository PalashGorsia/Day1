from datetime import date, datetime

import pytest

from doctor_agent.exceptions import (InvalidStateError, NotFoundError, SlotUnavailableError,
                                     ValidationError)
from tests.conftest import EMAIL

MONDAY = date(2026, 12, 14)


def at(hhmm: str, day: date = MONDAY) -> datetime:
    return datetime.combine(day, datetime.strptime(hhmm, "%H:%M").time())


def book(app, hhmm="09:00", email=EMAIL):
    return app.appointments.book(1, at(hhmm), "Ravi Kumar", email)


def free_times(app, day=MONDAY):
    return [s.strftime("%H:%M") for s in app.doctors.available_slots(1, day)]


# --- Doctors and slots ---------------------------------------------------------

def test_find_doctors_by_specialization(app):
    assert [d.name for d in app.doctors.find(specialization="cardio")] == ["Dr. Asha Mehta", "Dr. Rohan Verma"]


def test_slots_follow_schedule(app):
    slots = free_times(app)
    assert slots[0] == "09:00" and slots[-1] == "12:30" and len(slots) == 8
    assert free_times(app, date(2026, 12, 15)) == []  # Tuesday off


def test_past_slots_hidden(app, clock):
    clock.now = at("10:15")
    assert free_times(app)[0] == "10:30"


def test_past_date_and_unknown_doctor_rejected(app):
    with pytest.raises(SlotUnavailableError):
        app.doctors.available_slots(1, date(2026, 12, 1))
    with pytest.raises(NotFoundError):
        app.doctors.available_slots(99, MONDAY)


# --- Booking ---------------------------------------------------------------------

def test_book_removes_slot_and_blocks_double_booking(app):
    appt = book(app)
    assert appt.is_booked and appt.doctor_name == "Dr. Asha Mehta" and appt.patient_email == EMAIL
    assert "09:00" not in free_times(app)
    with pytest.raises(SlotUnavailableError):
        book(app, email="other@example.com")


def test_cannot_book_outside_hours(app):
    with pytest.raises(SlotUnavailableError):
        book(app, "15:00")


def test_booking_needs_name_and_valid_email(app):
    with pytest.raises(ValidationError):
        app.appointments.book(1, at("09:00"), " ", EMAIL)
    with pytest.raises(ValidationError):
        app.appointments.book(1, at("09:00"), "Ravi", "not-an-email")


# --- Reschedule / cancel / list ----------------------------------------------------

def test_reschedule_frees_old_slot(app):
    appt = book(app)
    moved = app.appointments.reschedule(appt.id, EMAIL, at("11:00"))
    assert moved.start_at == at("11:00")
    assert "09:00" in free_times(app) and "11:00" not in free_times(app)


def test_cancel_requires_matching_email(app):
    appt = book(app)
    with pytest.raises(NotFoundError):
        app.appointments.cancel(appt.id, "someone@else.com")
    assert app.appointments.cancel(appt.id, EMAIL.upper()).status == "cancelled"
    assert "09:00" in free_times(app)
    with pytest.raises(InvalidStateError):
        app.appointments.cancel(appt.id, EMAIL)


def test_list_shows_upcoming_only(app, clock):
    book(app, "09:00")
    book(app, "12:00")
    clock.now = at("10:00")
    assert [a.start_at for a in app.appointments.list_for_patient(EMAIL)] == [at("12:00")]
    assert len(app.appointments.list_for_patient(EMAIL, include_past=True)) == 2


# --- Reminders ------------------------------------------------------------------------

def test_due_reminders_sent_once(app, notifier):
    book(app)
    assert len(app.reminders.send_due()) == 1
    assert app.reminders.send_due() == []
    assert notifier.sent[0][0] == EMAIL


def test_reschedule_resets_reminder(app):
    appt = book(app)
    app.reminders.send_due()
    app.appointments.reschedule(appt.id, EMAIL, at("11:00"))
    assert [a.id for a in app.reminders.send_due()] == [appt.id]
