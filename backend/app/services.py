"""Pure deterministic backend business logic (NO AI/LLM imports).

Every read/write goes straight through MongoDB atomic operations so AI agents
cannot invent stock, invent slots, or confirm unsuccessful transactions.
"""

import re
import uuid
from datetime import datetime, timezone
from typing import Any

from motor.motor_asyncio import AsyncIOMotorDatabase


class ServiceError(Exception):
    def __init__(self, message: str, status_code: int = 400) -> None:
        super().__init__(message)
        self.message = message
        self.status_code = status_code


# ==============================================================================
# WORKFLOW 1: GENERIC ORDERING (Flowers in a forest, clinic items, anything!)
# ==============================================================================

async def search_items(db: AsyncIOMotorDatabase, query: str | None = None) -> list[dict[str, Any]]:
    filter_q: dict[str, Any] = {}
    if query:
        regex = {"$regex": re.escape(query.strip()), "$options": "i"}
        filter_q["$or"] = [{"name": regex}, {"category": regex}, {"description": regex}]
    return await db["items"].find(filter_q, {"_id": 0}).sort("item_id", 1).to_list(length=50)


async def calculate_order_quote(
    db: AsyncIOMotorDatabase,
    item_id: str,
    quantity: int,
    delivery_location: str = "Standard Address",
) -> dict[str, Any]:
    if quantity <= 0:
        raise ServiceError("Quantity must be at least 1.")

    item = await db["items"].find_one({"item_id": item_id}, {"_id": 0})
    if not item:
        raise ServiceError(f"Item '{item_id}' not found in catalog.", status_code=404)

    in_stock = item["stock_qty"] >= quantity
    subtotal = round(item["unit_price"] * quantity, 2)
    # Remote/forest delivery example fee
    is_remote = any(w in delivery_location.lower() for w in ["forest", "cabin", "trail", "camp"])
    delivery_fee = 8.00 if is_remote else 4.00
    total = round(subtotal + delivery_fee, 2)

    return {
        "item_id": item["item_id"],
        "item_name": item["name"],
        "category": item["category"],
        "quantity": quantity,
        "unit_price": item["unit_price"],
        "stock_available": item["stock_qty"],
        "can_order": in_stock,
        "delivery_location": delivery_location,
        "subtotal": subtotal,
        "delivery_fee": delivery_fee,
        "total_amount": total,
        "reason": None if in_stock else f"Only {item['stock_qty']} unit(s) in stock (requested {quantity}).",
    }


async def place_order(
    db: AsyncIOMotorDatabase,
    customer_name: str,
    item_id: str,
    quantity: int,
    delivery_location: str = "Forest Cabin #4",
    confirm: bool = False,
) -> dict[str, Any]:
    if not confirm:
        raise ServiceError("Explicit confirmation is required before placing an order.")

    quote = await calculate_order_quote(db, item_id, quantity, delivery_location)
    if not quote["can_order"]:
        raise ServiceError(f"Order rejected: {quote['reason']}", status_code=409)

    # Atomic stock decrement prevents overselling!
    updated_item = await db["items"].find_one_and_update(
        {"item_id": item_id, "stock_qty": {"$gte": quantity}},
        {"$inc": {"stock_qty": -quantity}},
        return_document=True,
        projection={"_id": 0},
    )
    if not updated_item:
        raise ServiceError(f"Insufficient live stock for {item_id}.", status_code=409)

    now = datetime.now(timezone.utc)
    order = {
        "order_id": f"ORD-{uuid.uuid4().hex[:6].upper()}",
        "customer_name": customer_name,
        "item_id": quote["item_id"],
        "item_name": quote["item_name"],
        "quantity": quantity,
        "delivery_location": delivery_location,
        "subtotal": quote["subtotal"],
        "delivery_fee": quote["delivery_fee"],
        "total_amount": quote["total_amount"],
        "remaining_stock_after_order": updated_item["stock_qty"],
        "status": "confirmed",
        "created_at": now.isoformat(),
    }
    try:
        await db["orders"].insert_one({**order})
    except Exception:
        await db["items"].update_one({"item_id": item_id}, {"$inc": {"stock_qty": quantity}})
        raise
    return order


async def get_orders(db: AsyncIOMotorDatabase, order_id: str | None = None) -> list[dict[str, Any]]:
    query = {"order_id": order_id} if order_id else {}
    return await db["orders"].find(query, {"_id": 0}).sort("created_at", -1).to_list(length=50)


# ==============================================================================
# WORKFLOW 2: APPOINTMENT BOOKING (Patient & Provider Slots)
# ==============================================================================

async def search_providers(db: AsyncIOMotorDatabase, specialty: str | None = None) -> list[dict[str, Any]]:
    query: dict[str, Any] = {}
    if specialty:
        query["specialty"] = {"$regex": re.escape(specialty.strip()), "$options": "i"}
    return await db["providers"].find(query, {"_id": 0}).sort("provider_id", 1).to_list(length=50)


async def get_open_slots(db: AsyncIOMotorDatabase, provider_id: str | None = None) -> list[dict[str, Any]]:
    query: dict[str, Any] = {"is_booked": False}
    if provider_id:
        query["provider_id"] = provider_id
    slots = await db["slots"].find(query, {"_id": 0}).sort([("date", 1), ("time", 1)]).to_list(length=50)
    providers = {
        p["provider_id"]: p
        for p in await db["providers"].find({}, {"_id": 0}).to_list(length=50)
    }
    for s in slots:
        prov = providers.get(s["provider_id"], {})
        s["provider_name"] = prov.get("name", s["provider_id"])
        s["specialty"] = prov.get("specialty", "Clinic")
        s["fee"] = prov.get("fee", 0)
    return slots


async def book_appointment(
    db: AsyncIOMotorDatabase,
    patient_name: str,
    slot_id: str,
    reason: str = "Consultation",
) -> dict[str, Any]:
    # Atomic slot lock prevents double-booking!
    claimed = await db["slots"].find_one_and_update(
        {"slot_id": slot_id, "is_booked": False},
        {"$set": {"is_booked": True}},
        return_document=True,
        projection={"_id": 0},
    )
    if not claimed:
        raise ServiceError(f"Slot '{slot_id}' does not exist or is already booked.", status_code=409)

    provider = await db["providers"].find_one({"provider_id": claimed["provider_id"]}, {"_id": 0})
    now = datetime.now(timezone.utc)
    appointment = {
        "appointment_id": f"APT-{uuid.uuid4().hex[:6].upper()}",
        "patient_name": patient_name,
        "provider_id": claimed["provider_id"],
        "provider_name": provider["name"] if provider else claimed["provider_id"],
        "specialty": provider["specialty"] if provider else "General",
        "slot_id": claimed["slot_id"],
        "date": claimed["date"],
        "time": claimed["time"],
        "reason": reason,
        "status": "booked",
        "created_at": now.isoformat(),
    }
    try:
        await db["appointments"].insert_one({**appointment})
    except Exception:
        await db["slots"].update_one({"slot_id": slot_id}, {"$set": {"is_booked": False}})
        raise
    return appointment


async def cancel_appointment(db: AsyncIOMotorDatabase, appointment_id: str) -> dict[str, Any]:
    appt = await db["appointments"].find_one({"appointment_id": appointment_id}, {"_id": 0})
    if not appt:
        raise ServiceError(f"Appointment '{appointment_id}' not found.", status_code=404)
    if appt["status"] == "cancelled":
        raise ServiceError(f"Appointment '{appointment_id}' is already cancelled.")

    updated = await db["appointments"].find_one_and_update(
        {"appointment_id": appointment_id},
        {"$set": {"status": "cancelled"}},
        return_document=True,
        projection={"_id": 0},
    )
    await db["slots"].update_one({"slot_id": appt["slot_id"]}, {"$set": {"is_booked": False}})
    return updated


async def get_appointments(db: AsyncIOMotorDatabase) -> list[dict[str, Any]]:
    return await db["appointments"].find({}, {"_id": 0}).sort("created_at", -1).to_list(length=50)
