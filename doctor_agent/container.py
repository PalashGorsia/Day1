"""Builds and connects all the parts in one place (dependency wiring).

    database -> repositories -> services
                                   ^
                                notifier

Tests build a Container with a temporary database, a fake notifier and a fixed clock.
"""

import sqlite3
from dataclasses import dataclass
from datetime import datetime
from typing import Callable

from .config import Settings
from .notifications import Notifier, build_notifier
from .services import AppointmentService, DoctorService, ReminderService
from .storage import AppointmentRepository, DoctorRepository, connect


@dataclass
class Container:
    conn: sqlite3.Connection
    doctors: DoctorService
    appointments: AppointmentService
    reminders: ReminderService
    clock: Callable[[], datetime]


def build_container(settings: Settings | None = None, *, conn: sqlite3.Connection | None = None,
                    notifier: Notifier | None = None,
                    clock: Callable[[], datetime] = datetime.now) -> Container:
    if conn is None or notifier is None:
        if settings is None:
            raise ValueError("settings are needed unless both conn and notifier are given")
    conn = conn or connect(settings.db_path)
    notifier = notifier or build_notifier(settings)

    doctor_repo = DoctorRepository(conn)
    appointment_repo = AppointmentRepository(conn)

    doctors = DoctorService(doctor_repo, appointment_repo, clock)
    appointments = AppointmentService(appointment_repo, doctors, clock)
    reminders = ReminderService(appointment_repo, appointments, notifier, clock)
    return Container(conn, doctors, appointments, reminders, clock)
