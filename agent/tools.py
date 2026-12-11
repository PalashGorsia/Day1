"""Tool definitions (JSON schema, provider-neutral) mapped onto the business logic."""
from . import logic

_S = {"type": "string"}


def _obj(props: dict, required: list[str] | None = None) -> dict:
    return {"type": "object", "properties": props, "required": required if required is not None else list(props)}


TOOLS = [
    ("list_doctors", "List clinic doctors and specialties.", _obj({}),
     lambda a: logic.list_doctors()),
    ("check_available_slots", "Free 30-minute slots for a doctor on a date.",
     _obj({"date": {**_S, "description": "YYYY-MM-DD"}, "doctor": _S}),
     lambda a: logic.check_available_slots(a["date"], a["doctor"])),
    ("book_appointment",
     "Book a clinic appointment. Call only after the patient explicitly confirmed.",
     _obj({"patient": _S, "doctor": _S, "date": {**_S, "description": "YYYY-MM-DD"},
           "time": {**_S, "description": "24h HH:MM"}}),
     lambda a: logic.book_appointment(a["patient"], a["doctor"], a["date"], a["time"])),
    ("cancel_appointment", "Cancel a clinic appointment by id.", _obj({"id": _S}),
     lambda a: logic.cancel_appointment(a["id"])),
    ("list_flowers", "List flowers in stock with price per stem (INR).", _obj({}),
     lambda a: logic.list_flowers()),
    ("create_order",
     "Create a flower order. Call only after the customer explicitly confirmed.",
     _obj({"customer": _S,
           "items": {"type": "array", "items": _obj({"flower": _S, "quantity": {"type": "integer"}})},
           "delivery_date": {**_S, "description": "YYYY-MM-DD"}, "address": _S}),
     lambda a: logic.create_order(a["customer"], a["items"], a["delivery_date"], a["address"])),
    ("check_order_status", "Look up a flower order by id.", _obj({"id": _S}),
     lambda a: logic.check_order_status(a["id"])),
]

HANDLERS = {name: fn for name, _, _, fn in TOOLS}
SCHEMAS = [{"type": "function", "function": {"name": n, "description": d, "parameters": p}}
           for n, d, p, _ in TOOLS]
