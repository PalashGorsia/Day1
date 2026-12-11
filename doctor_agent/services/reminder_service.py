"""Appointment reminders: one on request, or all that are due."""

from datetime import datetime, timedelta
from typing import Callable

from ..exceptions import InvalidStateError
from ..models import Appointment
from ..notifications import Notifier
from ..storage import AppointmentRepository
from .appointment_service import AppointmentService


def reminder_message(appt: Appointment) -> tuple[str, str]:
    when = appt.start_at.strftime("%a %d %b %Y at %H:%M")
    subject = f"Reminder: appointment with {appt.doctor_name} on {when}"
    body = (
        f"Hello {appt.patient_name},\n\n"
        f"This is a reminder of your appointment:\n"
        f"  Doctor:   {appt.doctor_name} ({appt.specialization})\n"
        f"  Where:    {appt.hospital}\n"
        f"  When:     {when}\n"
        f"  Booking:  #{appt.id}\n\n"
        f"Need to change it? Ask the appointment assistant to reschedule or cancel.\n"
    )
    return subject, body


class ReminderService:
    def __init__(self, appointments: AppointmentRepository, appointment_service: AppointmentService,
                 notifier: Notifier, clock: Callable[[], datetime] = datetime.now):
        self.appointments = appointments
        self.appointment_service = appointment_service
        self.notifier = notifier
        self.clock = clock

    def send(self, appointment_id: int, patient_email: str) -> Appointment:
        appt = self.appointment_service.get_for_patient(appointment_id, patient_email)
        if not appt.is_booked:
            raise InvalidStateError("Cannot send a reminder for a cancelled appointment.")
        self._deliver(appt)
        return appt

    def send_due(self, within_hours: int = 24) -> list[Appointment]:
        """Remind every booked appointment in the window that has not been reminded yet."""
        now = self.clock()
        due = self.appointments.due_for_reminder(now, now + timedelta(hours=within_hours))
        for appt in due:
            self._deliver(appt)
        return due

    def _deliver(self, appt: Appointment) -> None:
        self.notifier.send(appt.patient_email, *reminder_message(appt))
        self.appointments.mark_reminder_sent(appt.id)
