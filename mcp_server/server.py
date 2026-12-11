"""MCP server: the agent's tools (its "body").

Run on its own for a quick look:  python mcp_server/server.py
The agent starts it for you over stdio.

BOOKING_APP tells the server which software it is running inside:
  clinic  -> only clinic tools
  florist -> only florist tools
  auto    -> both (the agent works out the intent from the request)
"""

from __future__ import annotations

import os
from datetime import datetime

from mcp.server.mcpserver import MCPServer
from mcp.server.mcpserver.exceptions import ToolError

from providers import BookingError, get_clinic_provider, get_florist_provider

APP = os.environ.get("BOOKING_APP", "auto").lower()
if APP not in {"clinic", "florist", "auto"}:
    APP = "auto"

mcp = MCPServer("booking-tools")


def _run(fn, *args):
    """Turn a BookingError into a clear message the agent can act on."""
    try:
        return fn(*args)
    except BookingError as e:
        raise ToolError(str(e)) from None


@mcp.tool()
def get_runtime_context() -> dict:
    """Which software this agent runs inside (clinic, florist or auto), today's date and the local time.
    Call this first so relative dates like 'tomorrow' or 'next Monday' are worked out correctly."""
    now = datetime.now()
    return {
        "app": APP,
        "today": now.date().isoformat(),
        "weekday": now.strftime("%A"),
        "local_time": now.strftime("%H:%M"),
        "services": {"clinic": ["appointment booking"], "florist": ["flower orders"],
                     "auto": ["appointment booking", "flower orders"]}[APP],
    }


if APP in {"clinic", "auto"}:
    clinics = get_clinic_provider()

    @mcp.tool()
    def search_clinics(city: str = "", specialty: str = "") -> dict:
        """Find clinics from the connected third-party clinic systems.
        Both filters are optional and match part of the text (e.g. city='pune', specialty='dent')."""
        return {"clinics": _run(clinics.list_clinics, city or None, specialty or None)}

    @mcp.tool()
    def list_doctors(clinic_id: str = "", specialty: str = "") -> dict:
        """List doctors with specialty, fee, working days and hours. Filter by clinic id and/or specialty."""
        return {"doctors": _run(clinics.list_doctors, clinic_id or None, specialty or None)}

    @mcp.tool()
    def get_free_slots(doctor_id: str, date: str) -> dict:
        """Free appointment times (HH:MM) for one doctor on one date (YYYY-MM-DD)."""
        return _run(clinics.free_slots, doctor_id, date)

    @mcp.tool()
    def book_appointment(doctor_id: str, date: str, time: str, patient_name: str,
                         patient_phone: str, reason: str = "") -> dict:
        """Book a clinic appointment. Only call after the user has confirmed every detail.
        date is YYYY-MM-DD, time is HH:MM and must be one of get_free_slots' times."""
        return _run(clinics.book, doctor_id, date, time, patient_name, patient_phone, reason)

    @mcp.tool()
    def get_appointment(reference: str) -> dict:
        """Look up an appointment by its reference (APT-XXXXXX)."""
        return _run(clinics.get, reference)

    @mcp.tool()
    def cancel_appointment(reference: str) -> dict:
        """Cancel an appointment by its reference. Only call after the user has confirmed."""
        return _run(clinics.cancel, reference)


if APP in {"florist", "auto"}:
    florist = get_florist_provider()

    @mcp.tool()
    def list_flower_products(occasion: str = "", max_price: int = 0) -> dict:
        """Florist catalogue with prices (INR) and stock. Optional filters: occasion (e.g. 'birthday') and
        max_price (0 means no limit)."""
        return _run(florist.list_products, occasion or None, max_price or None)

    @mcp.tool()
    def get_delivery_windows(date: str) -> dict:
        """Delivery windows (morning / afternoon / evening) and whether each is free on a date (YYYY-MM-DD)."""
        return _run(florist.delivery_windows, date)

    @mcp.tool()
    def place_flower_order(product_id: str, quantity: int, customer_name: str, customer_phone: str,
                           recipient_name: str, delivery_address: str, delivery_date: str,
                           delivery_window: str, card_message: str = "") -> dict:
        """Place a flower order. Only call after the user has confirmed every detail.
        delivery_window is morning, afternoon or evening. The address must include the city."""
        return _run(florist.place_order, product_id, quantity, customer_name, customer_phone,
                    recipient_name, delivery_address, delivery_date, delivery_window, card_message)

    @mcp.tool()
    def get_flower_order(reference: str) -> dict:
        """Look up a flower order by its reference (ORD-XXXXXX)."""
        return _run(florist.get, reference)


if __name__ == "__main__":
    mcp.run()  # stdio transport
