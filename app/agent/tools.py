from typing import Any

from app.services.clinic_service import ClinicService
from app.services.flower_service import FlowerService


class UnifiedToolbox:
    """Exposes unified Clinic and Flourished tools to the AI agent."""

    def __init__(self, clinic: ClinicService, flower: FlowerService) -> None:
        self.clinic = clinic
        self.flower = flower

    # ── Clinic Tools ──────────────────────────────────────────────────────────

    def clinic_list_doctors(self, specialty: str = "") -> dict[str, Any]:
        """List available doctors at the Clinic, optionally filtered by specialty."""
        doctors = self.clinic.list_doctors(specialty=specialty or None)
        return {"ok": True, "doctors": doctors}

    def clinic_book_appointment(
        self,
        patient_name: str,
        appointment_date: str,
        appointment_time: str,
        doctor_name: str = "",
        specialty: str = "",
        patient_phone: str = "",
        reason: str = "General Consultation",
    ) -> dict[str, Any]:
        """Book a Clinic appointment for a patient on a given date (YYYY-MM-DD) and time (e.g., 10:00 AM)."""
        return self.clinic.book_appointment(
            patient_name=patient_name,
            appointment_date=appointment_date,
            appointment_time=appointment_time,
            doctor_name=doctor_name or None,
            specialty=specialty or None,
            patient_phone=patient_phone,
            reason=reason,
        )

    def clinic_list_appointments(
        self, patient_name: str = "", booking_ref: str = ""
    ) -> dict[str, Any]:
        """Look up existing Clinic appointments by patient name or booking reference (e.g., CLN-123456)."""
        appointments = self.clinic.list_appointments(
            patient_name=patient_name or None,
            booking_ref=booking_ref or None,
        )
        return {"ok": True, "appointments": appointments}

    def clinic_reschedule_appointment(
        self, booking_ref: str, new_date: str, new_time: str
    ) -> dict[str, Any]:
        """Reschedule an existing Clinic appointment by booking reference to a new date and time."""
        return self.clinic.reschedule_appointment(
            booking_ref=booking_ref, new_date=new_date, new_time=new_time
        )

    def clinic_cancel_appointment(self, booking_ref: str) -> dict[str, Any]:
        """Cancel an existing Clinic appointment using its booking reference (e.g., CLN-123456)."""
        return self.clinic.cancel_appointment(booking_ref=booking_ref)

    # ── Flourished (Flower Business) Tools ────────────────────────────────────

    def flower_list_catalog(self, query: str = "") -> dict[str, Any]:
        """List available flowers, bouquets, and arrangements from Flourished, optionally filtered by keyword."""
        items = self.flower.list_catalog(query=query or None)
        return {"ok": True, "catalog": items}

    def flower_place_order(
        self,
        customer_name: str,
        item_name: str,
        delivery_address: str,
        delivery_date: str,
        quantity: int = 1,
        customer_phone: str = "",
        gift_message: str = "",
    ) -> dict[str, Any]:
        """Place a flower order with Flourished including item name, quantity, delivery address, and delivery date."""
        return self.flower.place_order(
            customer_name=customer_name,
            item_name=item_name,
            delivery_address=delivery_address,
            delivery_date=delivery_date,
            quantity=quantity,
            customer_phone=customer_phone,
            gift_message=gift_message,
        )

    def flower_list_orders(
        self, customer_name: str = "", order_ref: str = ""
    ) -> dict[str, Any]:
        """Look up existing Flourished flower orders by customer name or order reference (e.g., FLR-123456)."""
        orders = self.flower.list_orders(
            customer_name=customer_name or None,
            order_ref=order_ref or None,
        )
        return {"ok": True, "orders": orders}

    def flower_update_order(
        self,
        order_ref: str,
        delivery_date: str = "",
        delivery_address: str = "",
        gift_message: str = "",
    ) -> dict[str, Any]:
        """Update delivery date, delivery address, or gift message for an existing Flourished order."""
        return self.flower.update_order(
            order_ref=order_ref,
            delivery_date=delivery_date or None,
            delivery_address=delivery_address or None,
            gift_message=gift_message if gift_message else None,
        )

    def flower_cancel_order(self, order_ref: str) -> dict[str, Any]:
        """Cancel an existing Flourished flower order using its order reference (e.g., FLR-123456)."""
        return self.flower.cancel_order(order_ref=order_ref)

    def as_callables(self) -> list[Any]:
        """Return all tool methods for Gemini function calling."""
        return [
            self.clinic_list_doctors,
            self.clinic_book_appointment,
            self.clinic_list_appointments,
            self.clinic_reschedule_appointment,
            self.clinic_cancel_appointment,
            self.flower_list_catalog,
            self.flower_place_order,
            self.flower_list_orders,
            self.flower_update_order,
            self.flower_cancel_order,
        ]
