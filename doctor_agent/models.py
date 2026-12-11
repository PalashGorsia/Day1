"""Plain data objects passed between layers."""

from dataclasses import dataclass, field
from datetime import datetime

DATETIME_FORMAT = "%Y-%m-%dT%H:%M"  # how times are stored and exchanged, e.g. 2026-12-14T10:00
WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]


class AppointmentStatus:
    BOOKED = "booked"
    CANCELLED = "cancelled"


@dataclass(frozen=True)
class WorkingHours:
    weekday: int          # 0 = Monday ... 6 = Sunday
    start: str            # 'HH:MM'
    end: str              # 'HH:MM'
    slot_minutes: int = 30

    def __str__(self) -> str:
        return f"{WEEKDAYS[self.weekday]} {self.start}-{self.end}"


@dataclass(frozen=True)
class Doctor:
    id: int
    name: str
    specialization: str
    hospital: str
    fee: int
    working_hours: list[WorkingHours] = field(default_factory=list)

    def to_dict(self) -> dict:
        return {
            "doctor_id": self.id,
            "name": self.name,
            "specialization": self.specialization,
            "hospital": self.hospital,
            "fee": self.fee,
            "working_hours": [str(h) for h in self.working_hours],
        }


@dataclass(frozen=True)
class Appointment:
    id: int
    doctor_id: int
    doctor_name: str
    specialization: str
    hospital: str
    fee: int
    start_at: datetime
    patient_name: str
    patient_email: str
    patient_phone: str | None
    reason: str | None
    status: str
    reminder_sent: bool

    @property
    def is_booked(self) -> bool:
        return self.status == AppointmentStatus.BOOKED

    def to_dict(self) -> dict:
        return {
            "appointment_id": self.id,
            "doctor": self.doctor_name,
            "specialization": self.specialization,
            "hospital": self.hospital,
            "fee": self.fee,
            "start_at": self.start_at.strftime(DATETIME_FORMAT),
            "patient_name": self.patient_name,
            "reason": self.reason,
            "status": self.status,
        }
