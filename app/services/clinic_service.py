import uuid
from typing import Any

from app.database import get_connection


class ClinicService:
    """Manages Clinic doctors, availability, and patient appointments."""

    def __init__(self, db_path: str | None = None) -> None:
        self.db_path = db_path

    def list_doctors(self, specialty: str | None = None) -> list[dict[str, Any]]:
        with get_connection(self.db_path) as conn:
            if specialty:
                rows = conn.execute(
                    "SELECT id, name, specialty, available_days FROM clinic_doctors WHERE LOWER(specialty) LIKE ?",
                    (f"%{specialty.strip().lower()}%",),
                ).fetchall()
            else:
                rows = conn.execute(
                    "SELECT id, name, specialty, available_days FROM clinic_doctors ORDER BY id"
                ).fetchall()
        return [dict(r) for r in rows]

    def _resolve_doctor(self, doctor_name: str | None, specialty: str | None) -> dict[str, Any] | None:
        doctors = self.list_doctors()
        if not doctors:
            return None
        if doctor_name:
            needle = doctor_name.strip().lower()
            for doc in doctors:
                if needle in doc["name"].lower():
                    return doc
        if specialty:
            needle = specialty.strip().lower()
            for doc in doctors:
                if needle in doc["specialty"].lower():
                    return doc
        return doctors[0] if not doctor_name else None

    def book_appointment(
        self,
        patient_name: str,
        appointment_date: str,
        appointment_time: str,
        doctor_name: str | None = None,
        specialty: str | None = None,
        patient_phone: str = "",
        reason: str = "General Consultation",
    ) -> dict[str, Any]:
        if not patient_name.strip():
            return {"ok": False, "message": "Patient name is required to book an appointment."}
        if not appointment_date.strip() or not appointment_time.strip():
            return {"ok": False, "message": "Both appointment date and time are required."}

        doctor = self._resolve_doctor(doctor_name, specialty)
        if not doctor:
            available = ", ".join(f"{d['name']} ({d['specialty']})" for d in self.list_doctors())
            return {
                "ok": False,
                "message": f"Doctor '{doctor_name}' was not found. Available doctors: {available}.",
            }

        with get_connection(self.db_path) as conn:
            conflict = conn.execute(
                """
                SELECT booking_ref FROM clinic_appointments
                WHERE doctor_name = ? AND appointment_date = ? AND appointment_time = ? AND status != 'cancelled'
                """,
                (doctor["name"], appointment_date.strip(), appointment_time.strip()),
            ).fetchone()
            if conflict:
                return {
                    "ok": False,
                    "message": (
                        f"{doctor['name']} already has a confirmed booking ({conflict['booking_ref']}) "
                        f"on {appointment_date} at {appointment_time}. Please choose another time."
                    ),
                }

            booking_ref = f"CLN-{uuid.uuid4().hex[:6].upper()}"
            conn.execute(
                """
                INSERT INTO clinic_appointments
                    (booking_ref, patient_name, patient_phone, doctor_name, specialty, appointment_date, appointment_time, reason, status)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'confirmed')
                """,
                (
                    booking_ref,
                    patient_name.strip(),
                    patient_phone.strip(),
                    doctor["name"],
                    doctor["specialty"],
                    appointment_date.strip(),
                    appointment_time.strip(),
                    reason.strip() or "General Consultation",
                ),
            )
            row = conn.execute(
                "SELECT * FROM clinic_appointments WHERE booking_ref = ?", (booking_ref,)
            ).fetchone()

        appt = dict(row)
        return {
            "ok": True,
            "message": (
                f"Appointment {booking_ref} confirmed for {appt['patient_name']} with "
                f"{appt['doctor_name']} ({appt['specialty']}) on {appt['appointment_date']} at {appt['appointment_time']}."
            ),
            "appointment": appt,
        }

    def list_appointments(
        self,
        patient_name: str | None = None,
        booking_ref: str | None = None,
        include_cancelled: bool = True,
    ) -> list[dict[str, Any]]:
        query = "SELECT * FROM clinic_appointments WHERE 1=1"
        params: list[Any] = []
        if booking_ref:
            query += " AND UPPER(booking_ref) = ?"
            params.append(booking_ref.strip().upper())
        if patient_name:
            query += " AND LOWER(patient_name) LIKE ?"
            params.append(f"%{patient_name.strip().lower()}%")
        if not include_cancelled:
            query += " AND status != 'cancelled'"
        query += " ORDER BY id DESC"

        with get_connection(self.db_path) as conn:
            rows = conn.execute(query, params).fetchall()
        return [dict(r) for r in rows]

    def reschedule_appointment(
        self,
        booking_ref: str,
        new_date: str,
        new_time: str,
    ) -> dict[str, Any]:
        ref = booking_ref.strip().upper()
        with get_connection(self.db_path) as conn:
            existing = conn.execute(
                "SELECT * FROM clinic_appointments WHERE UPPER(booking_ref) = ?", (ref,)
            ).fetchone()
            if not existing:
                return {"ok": False, "message": f"Appointment {ref} was not found."}
            if existing["status"] == "cancelled":
                return {"ok": False, "message": f"Appointment {ref} is already cancelled and cannot be rescheduled."}

            conflict = conn.execute(
                """
                SELECT booking_ref FROM clinic_appointments
                WHERE doctor_name = ? AND appointment_date = ? AND appointment_time = ?
                  AND status != 'cancelled' AND UPPER(booking_ref) != ?
                """,
                (existing["doctor_name"], new_date.strip(), new_time.strip(), ref),
            ).fetchone()
            if conflict:
                return {
                    "ok": False,
                    "message": (
                        f"{existing['doctor_name']} is already booked on {new_date} at {new_time} "
                        f"({conflict['booking_ref']})."
                    ),
                }

            conn.execute(
                """
                UPDATE clinic_appointments
                SET appointment_date = ?, appointment_time = ?, status = 'rescheduled'
                WHERE UPPER(booking_ref) = ?
                """,
                (new_date.strip(), new_time.strip(), ref),
            )
            updated = conn.execute(
                "SELECT * FROM clinic_appointments WHERE UPPER(booking_ref) = ?", (ref,)
            ).fetchone()

        appt = dict(updated)
        return {
            "ok": True,
            "message": (
                f"Appointment {ref} has been rescheduled to {appt['appointment_date']} "
                f"at {appt['appointment_time']} with {appt['doctor_name']}."
            ),
            "appointment": appt,
        }

    def cancel_appointment(self, booking_ref: str) -> dict[str, Any]:
        ref = booking_ref.strip().upper()
        with get_connection(self.db_path) as conn:
            existing = conn.execute(
                "SELECT * FROM clinic_appointments WHERE UPPER(booking_ref) = ?", (ref,)
            ).fetchone()
            if not existing:
                return {"ok": False, "message": f"Appointment {ref} was not found."}
            if existing["status"] == "cancelled":
                return {"ok": False, "message": f"Appointment {ref} is already cancelled."}

            conn.execute(
                "UPDATE clinic_appointments SET status = 'cancelled' WHERE UPPER(booking_ref) = ?",
                (ref,),
            )
            updated = conn.execute(
                "SELECT * FROM clinic_appointments WHERE UPPER(booking_ref) = ?", (ref,)
            ).fetchone()

        return {
            "ok": True,
            "message": f"Appointment {ref} for {updated['patient_name']} has been cancelled.",
            "appointment": dict(updated),
        }
