"""Read (data lookup) and Write (booking/cancellation) tools for the Clinic domain."""

import datetime
import uuid
from typing import Any, Dict, List, Optional

from backend.database import DatabaseManager
from backend.validators import validate_date_format, validate_name, validate_phone
from tools.registry import ToolDefinition, ToolRegistry


def register_clinic_tools(registry: ToolRegistry, db: DatabaseManager) -> None:
    """Register all clinic read and write tools into the registry."""

    def get_doctors(specialty: Optional[str] = None) -> Dict[str, Any]:
        with db.connect() as conn:
            if specialty:
                rows = conn.execute(
                    """
                    SELECT * FROM doctors
                    WHERE LOWER(specialty) LIKE ? OR LOWER(name) LIKE ?
                    ORDER BY id
                    """,
                    (f"%{specialty.strip().lower()}%", f"%{specialty.strip().lower()}%"),
                ).fetchall()
            else:
                rows = conn.execute("SELECT * FROM doctors ORDER BY id").fetchall()
        doctors = [dict(r) for r in rows]
        return {
            "status": "ok",
            "count": len(doctors),
            "doctors": doctors,
        }

    def get_clinic_slots(
        doctor_id: Optional[int] = None,
        doctor_name: Optional[str] = None,
        specialty: Optional[str] = None,
        slot_date: Optional[str] = None,
        include_booked: bool = False,
    ) -> Dict[str, Any]:
        today_str = datetime.date.today().isoformat()
        query = """
            SELECT cs.id AS slot_id, cs.doctor_id, d.name AS doctor_name,
                   d.specialty, d.consultation_fee, d.calendly_link,
                   cs.slot_date, cs.slot_time, cs.is_booked
            FROM clinic_slots cs
            JOIN doctors d ON d.id = cs.doctor_id
            WHERE cs.slot_date >= ?
        """
        params: List[Any] = [today_str]

        if not include_booked:
            query += " AND cs.is_booked = 0"
        if doctor_id is not None:
            query += " AND cs.doctor_id = ?"
            params.append(int(doctor_id))
        if doctor_name:
            query += " AND LOWER(d.name) LIKE ?"
            params.append(f"%{doctor_name.strip().lower()}%")
        if specialty:
            query += " AND LOWER(d.specialty) LIKE ?"
            params.append(f"%{specialty.strip().lower()}%")
        if slot_date:
            query += " AND cs.slot_date = ?"
            params.append(slot_date.strip())

        query += " ORDER BY cs.slot_date, cs.slot_time, d.id"

        with db.connect() as conn:
            rows = conn.execute(query, params).fetchall()
        slots = [dict(r) for r in rows]
        return {
            "status": "ok",
            "count": len(slots),
            "slots": slots,
        }

    def get_appointments(
        patient_name: Optional[str] = None,
        confirmation_code: Optional[str] = None,
    ) -> Dict[str, Any]:
        query = """
            SELECT a.*, d.name AS doctor_name, d.specialty, d.consultation_fee, d.calendly_link
            FROM appointments a
            JOIN doctors d ON d.id = a.doctor_id
            WHERE 1=1
        """
        params: List[Any] = []
        if patient_name:
            query += " AND LOWER(a.patient_name) LIKE ?"
            params.append(f"%{patient_name.strip().lower()}%")
        if confirmation_code:
            query += " AND UPPER(a.confirmation_code) = ?"
            params.append(confirmation_code.strip().upper())
        query += " ORDER BY a.id DESC"

        with db.connect() as conn:
            rows = conn.execute(query, params).fetchall()
        appointments = [dict(r) for r in rows]
        return {
            "status": "ok",
            "count": len(appointments),
            "appointments": appointments,
        }

    def book_appointment(
        doctor_id: int,
        slot_date: str,
        slot_time: str,
        patient_name: str,
        patient_phone: str,
        reason: str = "General Consultation",
    ) -> Dict[str, Any]:
        ok_name, clean_name = validate_name(patient_name, role="Patient name")
        if not ok_name:
            return {"status": "error", "error": clean_name}

        ok_phone, clean_phone = validate_phone(patient_phone)
        if not ok_phone:
            return {"status": "error", "error": clean_phone}

        ok_date, clean_date = validate_date_format(slot_date)
        if not ok_date:
            return {"status": "error", "error": clean_date}

        clean_time = str(slot_time).strip()
        clean_reason = (reason or "General Consultation").strip() or "General Consultation"

        with db.connect(immediate=True) as conn:
            doctor = conn.execute(
                "SELECT * FROM doctors WHERE id = ?", (int(doctor_id),)
            ).fetchone()
            if not doctor:
                return {"status": "error", "error": f"Doctor ID {doctor_id} does not exist."}

            slot = conn.execute(
                """
                SELECT * FROM clinic_slots
                WHERE doctor_id = ? AND slot_date = ? AND slot_time = ?
                """,
                (doctor["id"], clean_date, clean_time),
            ).fetchone()
            if not slot:
                avail = conn.execute(
                    """
                    SELECT slot_time FROM clinic_slots
                    WHERE doctor_id = ? AND slot_date = ? AND is_booked = 0
                    ORDER BY slot_time
                    """,
                    (doctor["id"], clean_date),
                ).fetchall()
                return {
                    "status": "error",
                    "error": f"No {clean_time} slot exists for {doctor['name']} on {clean_date}.",
                    "available_times": [r["slot_time"] for r in avail],
                }
            if slot["is_booked"]:
                avail = conn.execute(
                    """
                    SELECT slot_time FROM clinic_slots
                    WHERE doctor_id = ? AND slot_date = ? AND is_booked = 0
                    ORDER BY slot_time
                    """,
                    (doctor["id"], clean_date),
                ).fetchall()
                return {
                    "status": "error",
                    "error": f"{doctor['name']}'s {clean_time} slot on {clean_date} is already booked.",
                    "available_times": [r["slot_time"] for r in avail],
                }

            conn.execute(
                "UPDATE clinic_slots SET is_booked = 1 WHERE id = ?", (slot["id"],)
            )
            code = f"CLN-{datetime.date.today().strftime('%Y%m%d')}-{uuid.uuid4().hex[:4].upper()}"
            now_iso = datetime.datetime.now().isoformat(timespec="seconds")
            conn.execute(
                """
                INSERT INTO appointments (
                    confirmation_code, doctor_id, slot_id, slot_date, slot_time,
                    patient_name, patient_phone, reason, status, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'confirmed', ?)
                """,
                (
                    code,
                    doctor["id"],
                    slot["id"],
                    clean_date,
                    clean_time,
                    clean_name,
                    clean_phone,
                    clean_reason,
                    now_iso,
                ),
            )

        return {
            "status": "confirmed",
            "confirmation_code": code,
            "doctor_id": doctor["id"],
            "doctor_name": doctor["name"],
            "specialty": doctor["specialty"],
            "consultation_fee": doctor["consultation_fee"],
            "calendly_link": doctor["calendly_link"],
            "slot_date": clean_date,
            "slot_time": clean_time,
            "patient_name": clean_name,
            "patient_phone": clean_phone,
            "reason": clean_reason,
        }

    def cancel_appointment(confirmation_code: str) -> Dict[str, Any]:
        code = str(confirmation_code).strip().upper()
        with db.connect(immediate=True) as conn:
            appt = conn.execute(
                "SELECT * FROM appointments WHERE UPPER(confirmation_code) = ?", (code,)
            ).fetchone()
            if not appt:
                return {"status": "error", "error": f"Appointment '{code}' not found."}
            if appt["status"] == "cancelled":
                return {"status": "error", "error": f"Appointment '{code}' is already cancelled."}
            conn.execute(
                "UPDATE appointments SET status = 'cancelled' WHERE id = ?", (appt["id"],)
            )
            conn.execute(
                "UPDATE clinic_slots SET is_booked = 0 WHERE id = ?", (appt["slot_id"],)
            )
        return {
            "status": "cancelled",
            "confirmation_code": code,
            "slot_date": appt["slot_date"],
            "slot_time": appt["slot_time"],
        }

    registry.register(
        ToolDefinition(
            name="get_doctors",
            domain="clinic",
            category="read",
            description="List clinic doctors, specialties, consultation fees, and Calendly links.",
            parameters={
                "type": "object",
                "properties": {
                    "specialty": {
                        "type": "string",
                        "description": "Optional specialty or doctor name filter.",
                    }
                },
            },
            handler=get_doctors,
        )
    )

    registry.register(
        ToolDefinition(
            name="get_clinic_slots",
            domain="clinic",
            category="read",
            description="Check available clinic appointment time slots by doctor, specialty, or date.",
            parameters={
                "type": "object",
                "properties": {
                    "doctor_id": {"type": "integer", "description": "Optional doctor ID."},
                    "doctor_name": {"type": "string", "description": "Optional doctor name."},
                    "specialty": {"type": "string", "description": "Optional specialty."},
                    "slot_date": {
                        "type": "string",
                        "description": "Optional date filter in YYYY-MM-DD format.",
                    },
                    "include_booked": {
                        "type": "boolean",
                        "description": "Whether to include already-booked slots.",
                    },
                },
            },
            handler=get_clinic_slots,
        )
    )

    registry.register(
        ToolDefinition(
            name="get_appointments",
            domain="clinic",
            category="read",
            description="Fetch booked clinic appointments by patient name or confirmation code.",
            parameters={
                "type": "object",
                "properties": {
                    "patient_name": {"type": "string", "description": "Filter by patient name."},
                    "confirmation_code": {
                        "type": "string",
                        "description": "Filter by confirmation code.",
                    },
                },
            },
            handler=get_appointments,
        )
    )

    registry.register(
        ToolDefinition(
            name="book_appointment",
            domain="clinic",
            category="write",
            description="Book a clinic appointment atomically after validating slot availability and patient details.",
            parameters={
                "type": "object",
                "properties": {
                    "doctor_id": {"type": "integer", "description": "ID of the chosen doctor."},
                    "slot_date": {"type": "string", "description": "Appointment date (YYYY-MM-DD)."},
                    "slot_time": {"type": "string", "description": "Slot time (HH:MM)."},
                    "patient_name": {"type": "string", "description": "Patient full name."},
                    "patient_phone": {"type": "string", "description": "Patient phone number."},
                    "reason": {"type": "string", "description": "Reason for consultation."},
                },
                "required": [
                    "doctor_id",
                    "slot_date",
                    "slot_time",
                    "patient_name",
                    "patient_phone",
                ],
            },
            handler=book_appointment,
        )
    )

    registry.register(
        ToolDefinition(
            name="cancel_appointment",
            domain="clinic",
            category="write",
            description="Cancel an existing clinic appointment by confirmation code and free its slot.",
            parameters={
                "type": "object",
                "properties": {
                    "confirmation_code": {
                        "type": "string",
                        "description": "Confirmation code (e.g. CLN-...).",
                    }
                },
                "required": ["confirmation_code"],
            },
            handler=cancel_appointment,
        )
    )
