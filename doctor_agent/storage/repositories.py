"""Data access. The only place with SQL; returns model objects, applies no business rules."""

import sqlite3
from datetime import date, datetime

from ..exceptions import SlotUnavailableError
from ..models import DATETIME_FORMAT, Appointment, AppointmentStatus, Doctor, WorkingHours


class DoctorRepository:
    def __init__(self, conn: sqlite3.Connection):
        self.conn = conn

    def specializations(self) -> list[str]:
        return [r[0] for r in self.conn.execute("SELECT DISTINCT specialization FROM doctors ORDER BY 1")]

    def get(self, doctor_id: int) -> Doctor | None:
        row = self.conn.execute("SELECT * FROM doctors WHERE id = ?", (doctor_id,)).fetchone()
        return self._to_doctor(row) if row else None

    def search(self, specialization: str | None = None, name: str | None = None) -> list[Doctor]:
        sql, params = "SELECT * FROM doctors WHERE 1=1", []
        if specialization:
            sql += " AND specialization LIKE ?"
            params.append(f"%{specialization.strip()}%")
        if name:
            sql += " AND name LIKE ?"
            params.append(f"%{name.strip()}%")
        return [self._to_doctor(r) for r in self.conn.execute(sql + " ORDER BY name", params)]

    def _to_doctor(self, row: sqlite3.Row) -> Doctor:
        hours = [
            WorkingHours(h["weekday"], h["start_time"], h["end_time"], h["slot_minutes"])
            for h in self.conn.execute(
                "SELECT * FROM schedules WHERE doctor_id = ? ORDER BY weekday, start_time", (row["id"],)
            )
        ]
        return Doctor(row["id"], row["name"], row["specialization"], row["hospital"], row["fee"], hours)


class AppointmentRepository:
    _SELECT = """SELECT a.*, d.name AS doctor_name, d.specialization, d.hospital, d.fee
                 FROM appointments a JOIN doctors d ON d.id = a.doctor_id"""

    def __init__(self, conn: sqlite3.Connection):
        self.conn = conn

    def get(self, appointment_id: int) -> Appointment | None:
        row = self.conn.execute(f"{self._SELECT} WHERE a.id = ?", (appointment_id,)).fetchone()
        return self._to_appointment(row) if row else None

    def booked_times(self, doctor_id: int, day: date) -> set[datetime]:
        rows = self.conn.execute(
            "SELECT start_at FROM appointments WHERE doctor_id = ? AND status = ? AND start_at LIKE ?",
            (doctor_id, AppointmentStatus.BOOKED, f"{day.isoformat()}T%"),
        )
        return {datetime.strptime(r["start_at"], DATETIME_FORMAT) for r in rows}

    def for_patient(self, email: str, since: datetime | None = None) -> list[Appointment]:
        sql, params = f"{self._SELECT} WHERE a.patient_email = ?", [email]
        if since:
            sql += " AND a.start_at >= ?"
            params.append(since.strftime(DATETIME_FORMAT))
        return [self._to_appointment(r) for r in self.conn.execute(sql + " ORDER BY a.start_at", params)]

    def due_for_reminder(self, start: datetime, end: datetime) -> list[Appointment]:
        rows = self.conn.execute(
            f"""{self._SELECT} WHERE a.status = ? AND a.reminder_sent = 0
                AND a.start_at > ? AND a.start_at <= ? ORDER BY a.start_at""",
            (AppointmentStatus.BOOKED, start.strftime(DATETIME_FORMAT), end.strftime(DATETIME_FORMAT)),
        )
        return [self._to_appointment(r) for r in rows]

    def create(self, doctor_id: int, start_at: datetime, patient_name: str, patient_email: str,
               patient_phone: str | None, reason: str | None) -> int:
        try:
            with self.conn:
                cur = self.conn.execute(
                    """INSERT INTO appointments
                       (doctor_id, start_at, patient_name, patient_email, patient_phone, reason)
                       VALUES (?, ?, ?, ?, ?, ?)""",
                    (doctor_id, start_at.strftime(DATETIME_FORMAT), patient_name, patient_email,
                     patient_phone, reason),
                )
            return cur.lastrowid
        except sqlite3.IntegrityError:
            raise self._slot_taken(start_at)

    def update_start(self, appointment_id: int, start_at: datetime) -> None:
        """Move the appointment; the new time needs a fresh reminder."""
        try:
            with self.conn:
                self.conn.execute(
                    "UPDATE appointments SET start_at = ?, reminder_sent = 0 WHERE id = ?",
                    (start_at.strftime(DATETIME_FORMAT), appointment_id),
                )
        except sqlite3.IntegrityError:
            raise self._slot_taken(start_at)

    def update_status(self, appointment_id: int, status: str) -> None:
        with self.conn:
            self.conn.execute("UPDATE appointments SET status = ? WHERE id = ?", (status, appointment_id))

    def mark_reminder_sent(self, appointment_id: int) -> None:
        with self.conn:
            self.conn.execute("UPDATE appointments SET reminder_sent = 1 WHERE id = ?", (appointment_id,))

    @staticmethod
    def _slot_taken(start_at: datetime) -> SlotUnavailableError:
        # The unique index caught a booking made between our availability check and the write.
        return SlotUnavailableError(
            f"{start_at.strftime(DATETIME_FORMAT)} was just booked by someone else. Pick another slot."
        )

    @staticmethod
    def _to_appointment(row: sqlite3.Row) -> Appointment:
        return Appointment(
            id=row["id"], doctor_id=row["doctor_id"], doctor_name=row["doctor_name"],
            specialization=row["specialization"], hospital=row["hospital"], fee=row["fee"],
            start_at=datetime.strptime(row["start_at"], DATETIME_FORMAT),
            patient_name=row["patient_name"], patient_email=row["patient_email"],
            patient_phone=row["patient_phone"], reason=row["reason"], status=row["status"],
            reminder_sent=bool(row["reminder_sent"]),
        )
