"""Finding doctors and working out their free slots."""

from datetime import date, datetime, time, timedelta
from typing import Callable

from ..exceptions import NotFoundError, SlotUnavailableError
from ..models import Doctor
from ..storage import AppointmentRepository, DoctorRepository

MAX_DAYS_AHEAD = 60


class DoctorService:
    def __init__(self, doctors: DoctorRepository, appointments: AppointmentRepository,
                 clock: Callable[[], datetime] = datetime.now):
        self.doctors = doctors
        self.appointments = appointments
        self.clock = clock

    def specializations(self) -> list[str]:
        return self.doctors.specializations()

    def find(self, specialization: str | None = None, name: str | None = None) -> list[Doctor]:
        return self.doctors.search(specialization, name)

    def get(self, doctor_id: int) -> Doctor:
        doctor = self.doctors.get(doctor_id)
        if doctor is None:
            raise NotFoundError(f"No doctor with id {doctor_id}.")
        return doctor

    def available_slots(self, doctor_id: int, day: date) -> list[datetime]:
        """Slot start times = working hours that day, minus booked slots, minus past times."""
        doctor = self.get(doctor_id)
        now = self.clock()
        if day < now.date():
            raise SlotUnavailableError("That date is in the past.")
        if day > now.date() + timedelta(days=MAX_DAYS_AHEAD):
            raise SlotUnavailableError(f"Bookings open only {MAX_DAYS_AHEAD} days ahead.")

        booked = self.appointments.booked_times(doctor_id, day)
        slots = []
        for hours in doctor.working_hours:
            if hours.weekday != day.weekday():
                continue
            slot = datetime.combine(day, time.fromisoformat(hours.start))
            end = datetime.combine(day, time.fromisoformat(hours.end))
            step = timedelta(minutes=hours.slot_minutes)
            while slot + step <= end:
                if slot > now and slot not in booked:
                    slots.append(slot)
                slot += step
        return sorted(slots)

    def ensure_slot_free(self, doctor_id: int, start_at: datetime) -> None:
        if start_at not in self.available_slots(doctor_id, start_at.date()):
            raise SlotUnavailableError(
                f"{start_at:%Y-%m-%d %H:%M} is not an available slot for this doctor. "
                "Check available slots first."
            )
