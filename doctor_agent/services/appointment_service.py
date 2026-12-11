"""Booking, rescheduling, cancelling and listing appointments."""

from datetime import datetime
from typing import Callable

from ..exceptions import InvalidStateError, NotFoundError, ValidationError
from ..models import Appointment, AppointmentStatus
from ..storage import AppointmentRepository
from .doctor_service import DoctorService


def normalize_email(email: str) -> str:
    email = (email or "").strip().lower()
    if "@" not in email or "." not in email.split("@")[-1]:
        raise ValidationError("A valid patient email is required.")
    return email


class AppointmentService:
    def __init__(self, appointments: AppointmentRepository, doctors: DoctorService,
                 clock: Callable[[], datetime] = datetime.now):
        self.appointments = appointments
        self.doctors = doctors
        self.clock = clock

    def get_for_patient(self, appointment_id: int, patient_email: str) -> Appointment:
        """Owner check: the email must match the booking."""
        appt = self.appointments.get(appointment_id)
        # Same message whether the id is wrong or belongs to someone else.
        if appt is None or appt.patient_email != normalize_email(patient_email):
            raise NotFoundError(f"No appointment {appointment_id} found for {patient_email}.")
        return appt

    def book(self, doctor_id: int, start_at: datetime, patient_name: str, patient_email: str,
             patient_phone: str | None = None, reason: str | None = None) -> Appointment:
        name = (patient_name or "").strip()
        if not name:
            raise ValidationError("Patient name is required.")
        email = normalize_email(patient_email)
        self.doctors.ensure_slot_free(doctor_id, start_at)
        appointment_id = self.appointments.create(doctor_id, start_at, name, email, patient_phone, reason)
        return self.appointments.get(appointment_id)

    def reschedule(self, appointment_id: int, patient_email: str, new_start_at: datetime) -> Appointment:
        appt = self.get_for_patient(appointment_id, patient_email)
        if not appt.is_booked:
            raise InvalidStateError("This appointment is cancelled; book a new one instead.")
        self.doctors.ensure_slot_free(appt.doctor_id, new_start_at)
        self.appointments.update_start(appointment_id, new_start_at)
        return self.appointments.get(appointment_id)

    def cancel(self, appointment_id: int, patient_email: str) -> Appointment:
        appt = self.get_for_patient(appointment_id, patient_email)
        if not appt.is_booked:
            raise InvalidStateError("This appointment is already cancelled.")
        self.appointments.update_status(appointment_id, AppointmentStatus.CANCELLED)
        return self.appointments.get(appointment_id)

    def list_for_patient(self, patient_email: str, include_past: bool = False) -> list[Appointment]:
        since = None if include_past else self.clock()
        return self.appointments.for_patient(normalize_email(patient_email), since)
