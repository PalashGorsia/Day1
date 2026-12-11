"""Domain tools separating backend Data Access (read) and Booking Actions (write)."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Callable

from app.database import BookingDatabase
from app.playbook_engine import normalize_date, normalize_time, validate_playbook_state


@dataclass(frozen=True)
class ToolDefinition:
    """Metadata, JSON schema, and executor for a single agent tool."""

    name: str
    domain: str  # "clinic" | "florist"
    kind: str    # "read" | "write"
    description: str
    parameters: dict[str, Any]
    handler: Callable[[BookingDatabase, dict[str, Any]], dict[str, Any]]

    def to_openai_schema(self) -> dict[str, Any]:
        return {
            "type": "function",
            "function": {
                "name": self.name,
                "description": f"[{self.domain.upper()} | {self.kind.upper()}] {self.description}",
                "parameters": self.parameters,
            },
        }

    def to_gemini_declaration(self) -> dict[str, Any]:
        return {
            "name": self.name,
            "description": f"[{self.domain.upper()} | {self.kind.upper()}] {self.description}",
            "parameters": self.parameters,
        }


def _list_doctors(db: BookingDatabase, args: dict[str, Any]) -> dict[str, Any]:
    doctors = db.list_doctors(args.get("specialty"))
    return {"ok": True, "doctors": doctors, "count": len(doctors)}


def _get_available_slots(db: BookingDatabase, args: dict[str, Any]) -> dict[str, Any]:
    raw_date = args.get("date")
    norm_date, err = normalize_date(raw_date) if raw_date else (None, None)
    if err:
        return {"ok": False, "error": err, "available_slots": []}
    slots = db.get_available_slots(
        doctor_query=args.get("doctor_name"),
        slot_date=norm_date,
    )
    return {"ok": True, "available_slots": slots[:20], "total_open": len(slots)}


def _list_appointments(db: BookingDatabase, args: dict[str, Any]) -> dict[str, Any]:
    appts = db.list_appointments(args.get("patient_name"))
    return {"ok": True, "appointments": appts, "count": len(appts)}


def _book_appointment(db: BookingDatabase, args: dict[str, Any]) -> dict[str, Any]:
    required = ["patient_name", "patient_phone", "doctor_name", "date", "time_slot", "reason"]
    missing = [k for k in required if not str(args.get(k, "")).strip()]
    if missing:
        return {"ok": False, "error": f"Missing required appointment fields: {', '.join(missing)}"}
    norm_date, date_err = normalize_date(str(args["date"]))
    if date_err or not norm_date:
        return {"ok": False, "error": date_err or "Invalid appointment date."}
    norm_time, time_err = normalize_time(str(args["time_slot"]))
    if time_err or not norm_time:
        return {"ok": False, "error": time_err or "Invalid appointment time."}
    return db.book_appointment(
        patient_name=str(args["patient_name"]),
        patient_phone=str(args["patient_phone"]),
        doctor_query=str(args["doctor_name"]),
        slot_date=norm_date,
        time_slot=norm_time,
        reason=str(args["reason"]),
    )


def _cancel_appointment(db: BookingDatabase, args: dict[str, Any]) -> dict[str, Any]:
    booking_id = str(args.get("booking_id", "")).strip()
    if not booking_id:
        return {"ok": False, "error": "booking_id is required."}
    return db.cancel_appointment(booking_id)


def _list_flowers(db: BookingDatabase, args: dict[str, Any]) -> dict[str, Any]:
    flowers = db.list_flowers(args.get("query"))
    return {"ok": True, "flowers": flowers, "count": len(flowers)}


def _check_inventory(db: BookingDatabase, args: dict[str, Any]) -> dict[str, Any]:
    flower_item = str(args.get("flower_item", "")).strip()
    if not flower_item:
        return {"ok": False, "error": "flower_item is required."}
    qty = int(args.get("quantity", 1))
    return db.check_inventory(flower_item, qty)


def _list_orders(db: BookingDatabase, args: dict[str, Any]) -> dict[str, Any]:
    orders = db.list_flower_orders(args.get("customer_name"))
    return {"ok": True, "orders": orders, "count": len(orders)}


def _create_flower_order(db: BookingDatabase, args: dict[str, Any]) -> dict[str, Any]:
    required = [
        "customer_name",
        "customer_phone",
        "flower_item",
        "quantity",
        "delivery_date",
        "delivery_address",
    ]
    missing = [k for k in required if not str(args.get(k, "")).strip()]
    if missing:
        return {"ok": False, "error": f"Missing required order fields: {', '.join(missing)}"}
    try:
        qty = int(args["quantity"])
    except (TypeError, ValueError):
        return {"ok": False, "error": "quantity must be a whole number."}
    norm_date, date_err = normalize_date(str(args["delivery_date"]))
    if date_err or not norm_date:
        return {"ok": False, "error": date_err or "Invalid delivery date."}
    return db.create_flower_order(
        customer_name=str(args["customer_name"]),
        customer_phone=str(args["customer_phone"]),
        flower_query=str(args["flower_item"]),
        quantity=qty,
        delivery_date=norm_date,
        delivery_address=str(args["delivery_address"]),
        card_message=str(args.get("card_message", "")),
    )


def _cancel_flower_order(db: BookingDatabase, args: dict[str, Any]) -> dict[str, Any]:
    order_id = str(args.get("order_id", "")).strip()
    if not order_id:
        return {"ok": False, "error": "order_id is required."}
    return db.cancel_flower_order(order_id)


def _set_conversation_context(_db: BookingDatabase, args: dict[str, Any]) -> dict[str, Any]:
    intent = str(args.get("intent", "ambiguous")).lower()
    if intent not in ("clinic", "florist", "ambiguous"):
        intent = "ambiguous"
    slots = args.get("slots") or {}
    return {"ok": True, "intent": intent, "slots": slots}


def _validate_booking_inputs(db: BookingDatabase, args: dict[str, Any]) -> dict[str, Any]:
    domain = str(args.get("domain", "")).lower()
    if domain not in ("clinic", "florist"):
        return {"ok": False, "error": "domain must be 'clinic' or 'florist'."}
    slots = args.get("slots") or {}
    res = validate_playbook_state(domain, slots, db)
    return {
        "ok": res["valid"],
        "playbook": res["playbook"],
        "valid": res["valid"],
        "missing_slots": [m["name"] for m in res["missing_slots"]],
        "validation_errors": res["validation_errors"],
        "normalized_slots": res["normalized_slots"],
        "suggestions": res["suggestions"],
    }


_SHARED_SLOT_PROPERTIES: dict[str, Any] = {
    "patient_name": {"type": "string", "description": "Clinic: patient full name."},
    "patient_phone": {"type": "string", "description": "Clinic: patient contact phone."},
    "doctor_name": {"type": "string", "description": "Clinic: doctor name or specialty."},
    "date": {"type": "string", "description": "Clinic: appointment date (YYYY-MM-DD)."},
    "time_slot": {"type": "string", "description": "Clinic: appointment time slot (HH:MM)."},
    "reason": {"type": "string", "description": "Clinic: reason for visit."},
    "customer_name": {"type": "string", "description": "Florist: customer full name."},
    "customer_phone": {"type": "string", "description": "Florist: customer contact phone."},
    "flower_item": {"type": "string", "description": "Florist: bouquet/arrangement name."},
    "quantity": {"type": "integer", "description": "Florist: number of items."},
    "delivery_date": {"type": "string", "description": "Florist: delivery date (YYYY-MM-DD)."},
    "delivery_address": {"type": "string", "description": "Florist: delivery address."},
    "card_message": {"type": "string", "description": "Florist: optional gift card note."},
}


ALL_TOOLS: list[ToolDefinition] = [
    # Clinic tools
    ToolDefinition(
        name="list_doctors",
        domain="clinic",
        kind="read",
        description="List clinic doctors and specialties, optionally filtered by specialty or name.",
        parameters={
            "type": "object",
            "properties": {
                "specialty": {"type": "string", "description": "Optional specialty or doctor name filter."}
            },
        },
        handler=_list_doctors,
    ),
    ToolDefinition(
        name="get_available_slots",
        domain="clinic",
        kind="read",
        description="Check open clinic appointment slots for a doctor/specialty and/or YYYY-MM-DD date.",
        parameters={
            "type": "object",
            "properties": {
                "doctor_name": {"type": "string", "description": "Doctor name, ID, or specialty."},
                "date": {"type": "string", "description": "Date in YYYY-MM-DD format."},
            },
        },
        handler=_get_available_slots,
    ),
    ToolDefinition(
        name="list_appointments",
        domain="clinic",
        kind="read",
        description="List booked clinic appointments, optionally filtered by patient name.",
        parameters={
            "type": "object",
            "properties": {
                "patient_name": {"type": "string", "description": "Optional patient name filter."}
            },
        },
        handler=_list_appointments,
    ),
    ToolDefinition(
        name="book_appointment",
        domain="clinic",
        kind="write",
        description="Book a clinic appointment after confirming all required fields and slot availability.",
        parameters={
            "type": "object",
            "properties": {
                "patient_name": {"type": "string", "description": "Patient full name."},
                "patient_phone": {"type": "string", "description": "Patient contact phone number."},
                "doctor_name": {"type": "string", "description": "Doctor name, ID, or specialty."},
                "date": {"type": "string", "description": "Appointment date in YYYY-MM-DD format."},
                "time_slot": {"type": "string", "description": "24-hour slot time like 09:00 or 14:30."},
                "reason": {"type": "string", "description": "Reason for the clinic visit."},
            },
            "required": ["patient_name", "patient_phone", "doctor_name", "date", "time_slot", "reason"],
        },
        handler=_book_appointment,
    ),
    ToolDefinition(
        name="cancel_appointment",
        domain="clinic",
        kind="write",
        description="Cancel an existing clinic appointment by booking_id and release its time slot.",
        parameters={
            "type": "object",
            "properties": {
                "booking_id": {"type": "string", "description": "Appointment booking ID (e.g. APT-123456)."}
            },
            "required": ["booking_id"],
        },
        handler=_cancel_appointment,
    ),
    # Florist tools
    ToolDefinition(
        name="list_flowers",
        domain="florist",
        kind="read",
        description="List available flower bouquets/arrangements with prices and stock levels.",
        parameters={
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "Optional flower name or keyword filter."}
            },
        },
        handler=_list_flowers,
    ),
    ToolDefinition(
        name="check_inventory",
        domain="florist",
        kind="read",
        description="Verify whether a flower item exists and has enough stock for the requested quantity.",
        parameters={
            "type": "object",
            "properties": {
                "flower_item": {"type": "string", "description": "Flower bouquet name or ID."},
                "quantity": {"type": "integer", "description": "Requested quantity (>= 1)."},
            },
            "required": ["flower_item", "quantity"],
        },
        handler=_check_inventory,
    ),
    ToolDefinition(
        name="list_orders",
        domain="florist",
        kind="read",
        description="List existing florist orders, optionally filtered by customer name.",
        parameters={
            "type": "object",
            "properties": {
                "customer_name": {"type": "string", "description": "Optional customer name filter."}
            },
        },
        handler=_list_orders,
    ),
    ToolDefinition(
        name="create_flower_order",
        domain="florist",
        kind="write",
        description="Book a flower delivery order after verifying all required fields and stock.",
        parameters={
            "type": "object",
            "properties": {
                "customer_name": {"type": "string", "description": "Customer full name."},
                "customer_phone": {"type": "string", "description": "Customer contact phone number."},
                "flower_item": {"type": "string", "description": "Flower bouquet name or ID."},
                "quantity": {"type": "integer", "description": "Number of bouquets to order (>= 1)."},
                "delivery_date": {"type": "string", "description": "Delivery date in YYYY-MM-DD format."},
                "delivery_address": {"type": "string", "description": "Full delivery street address."},
                "card_message": {"type": "string", "description": "Optional gift card note."},
            },
            "required": [
                "customer_name",
                "customer_phone",
                "flower_item",
                "quantity",
                "delivery_date",
                "delivery_address",
            ],
        },
        handler=_create_flower_order,
    ),
    ToolDefinition(
        name="cancel_flower_order",
        domain="florist",
        kind="write",
        description="Cancel a flower order by order_id and restore inventory stock.",
        parameters={
            "type": "object",
            "properties": {
                "order_id": {"type": "string", "description": "Flower order ID (e.g. FLW-123456)."}
            },
            "required": ["order_id"],
        },
        handler=_cancel_flower_order,
    ),
    # Shared orchestration & playbook validation tools
    ToolDefinition(
        name="set_conversation_context",
        domain="shared",
        kind="read",
        description=(
            "Record the understood user intent ('clinic', 'florist', or 'ambiguous') and any "
            "slots extracted so far from the conversation."
        ),
        parameters={
            "type": "object",
            "properties": {
                "intent": {
                    "type": "string",
                    "enum": ["clinic", "florist", "ambiguous"],
                    "description": "Detected domain intent from the user's chat.",
                },
                "slots": {
                    "type": "object",
                    "description": "Key-value pairs of fields collected so far for the active domain.",
                    "properties": _SHARED_SLOT_PROPERTIES,
                },
            },
            "required": ["intent"],
        },
        handler=_set_conversation_context,
    ),
    ToolDefinition(
        name="validate_booking_inputs",
        domain="shared",
        kind="read",
        description=(
            "Validate collected slots against the clinic or florist playbook rules and live "
            "database availability/stock before calling book_appointment or create_flower_order."
        ),
        parameters={
            "type": "object",
            "properties": {
                "domain": {
                    "type": "string",
                    "enum": ["clinic", "florist"],
                    "description": "Target domain playbook to validate against.",
                },
                "slots": {
                    "type": "object",
                    "description": "Collected booking/order fields to validate.",
                    "properties": _SHARED_SLOT_PROPERTIES,
                },
            },
            "required": ["domain", "slots"],
        },
        handler=_validate_booking_inputs,
    ),
]


class ToolRegistry:
    """Runtime-aware tool registry exposing only tools allowed in the active environment."""

    def __init__(self, db: BookingDatabase) -> None:
        self.db = db
        self._by_name = {t.name: t for t in ALL_TOOLS}

    def get_tools(self, runtime_env: str = "auto", domain: str | None = None) -> list[ToolDefinition]:
        """Return tools permitted by runtime_env ('auto', 'clinic', or 'florist')."""
        allowed_domains: set[str]
        if runtime_env in ("clinic", "florist"):
            allowed_domains = {runtime_env, "shared"}
        elif domain in ("clinic", "florist"):
            allowed_domains = {domain, "shared"}
        else:
            allowed_domains = {"clinic", "florist", "shared"}
        return [t for t in ALL_TOOLS if t.domain in allowed_domains]

    def execute(
        self, name: str, args: dict[str, Any], runtime_env: str = "auto"
    ) -> dict[str, Any]:
        tool = self._by_name.get(name)
        if not tool:
            return {"ok": False, "error": f"Unknown tool '{name}'."}
        if runtime_env in ("clinic", "florist") and tool.domain not in (runtime_env, "shared"):
            return {
                "ok": False,
                "error": (
                    f"Tool '{name}' belongs to '{tool.domain}' domain and is blocked in "
                    f"'{runtime_env}' runtime environment."
                ),
            }
        return tool.handler(self.db, args or {})
