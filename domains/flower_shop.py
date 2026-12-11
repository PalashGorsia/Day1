"""Flower shop ordering: catalogue, delivery slots, place / find / cancel orders."""

from collections import Counter
from datetime import date, datetime, time, timedelta

from domain import Domain
from store import JsonStore

store = JsonStore("flower_orders.json")

CATALOG = {
    "P1": {"name": "Red Rose Bouquet (12 roses)", "price_inr": 899, "stock": 15},
    "P2": {"name": "Pink Tulip Bunch (10 tulips)", "price_inr": 699, "stock": 8},
    "P3": {"name": "White Lily Arrangement", "price_inr": 1199, "stock": 5},
    "P4": {"name": "Purple Orchid in Ceramic Pot", "price_inr": 1499, "stock": 4},
    "P5": {"name": "Seasonal Mixed Flowers", "price_inr": 799, "stock": 20},
    "P6": {"name": "Sunflower Bunch (6 stems)", "price_inr": 599, "stock": 10},
}

DELIVERY_SLOTS = {"morning": "09:00-12:00", "afternoon": "12:00-16:00", "evening": "16:00-20:00"}
DELIVERY_FEE_INR = 99
FREE_DELIVERY_ABOVE_INR = 1500
MAX_DAYS_AHEAD = 14


# ---------- helpers ----------

def _parse_date(value: str) -> date:
    try:
        day = datetime.strptime(value, "%Y-%m-%d").date()
    except ValueError:
        raise ValueError(f"'{value}' is not a valid date. Use YYYY-MM-DD.")
    if day < date.today():
        raise ValueError(f"{value} is in the past.")
    if day > date.today() + timedelta(days=MAX_DAYS_AHEAD):
        raise ValueError(f"Orders can be scheduled only {MAX_DAYS_AHEAD} days ahead.")
    return day


def _open_slots(day: date) -> list[str]:
    if day != date.today():
        return list(DELIVERY_SLOTS)
    # Same day: a slot needs at least 2 hours to prepare the flowers.
    # Compare full datetimes, not "HH:MM" text, so a cutoff after midnight works.
    cutoff = datetime.now() + timedelta(hours=2)
    return [
        name for name, window in DELIVERY_SLOTS.items()
        if datetime.combine(day, time.fromisoformat(window[:5])) >= cutoff
    ]


def _reserved(product_id: str) -> int:
    return sum(
        item["quantity"]
        for order in store.load() if order["status"] == "placed"
        for item in order["items"] if item["product_id"] == product_id
    )


def _available(product_id: str) -> int:
    return CATALOG[product_id]["stock"] - _reserved(product_id)


# ---------- tool handlers ----------

def list_products() -> dict:
    return {
        "products": [
            {"product_id": pid, "name": p["name"], "price_inr": p["price_inr"], "in_stock": _available(pid)}
            for pid, p in CATALOG.items()
        ],
        "delivery_fee_inr": DELIVERY_FEE_INR,
        "free_delivery_above_inr": FREE_DELIVERY_ABOVE_INR,
    }


def get_delivery_slots(date: str) -> dict:
    day = _parse_date(date)
    return {"date": day.isoformat(), "open_slots": {s: DELIVERY_SLOTS[s] for s in _open_slots(day)}}


def place_order(items: list[dict], customer_name: str, phone: str, delivery_address: str,
                delivery_date: str, delivery_slot: str, card_message: str) -> dict:
    if not items:
        raise ValueError("The order has no items.")
    day = _parse_date(delivery_date)
    if delivery_slot not in _open_slots(day):
        raise ValueError(f"Slot '{delivery_slot}' is not available on {delivery_date}. Check get_delivery_slots.")

    for item in items:
        if item["product_id"] not in CATALOG:
            raise ValueError(f"Unknown product_id '{item['product_id']}'. Call list_products first.")
        if item["quantity"] < 1:
            raise ValueError("Quantity must be at least 1.")
    # Check stock per product, adding up lines that repeat the same product.
    wanted = Counter()
    for item in items:
        wanted[item["product_id"]] += item["quantity"]
    for pid, qty in wanted.items():
        if qty > _available(pid):
            raise ValueError(f"Only {_available(pid)} of {CATALOG[pid]['name']} left in stock.")

    lines, subtotal = [], 0
    for item in items:
        pid, qty = item["product_id"], item["quantity"]
        line_total = CATALOG[pid]["price_inr"] * qty
        subtotal += line_total
        lines.append({"product_id": pid, "name": CATALOG[pid]["name"], "quantity": qty, "line_total_inr": line_total})

    delivery_fee = 0 if subtotal >= FREE_DELIVERY_ABOVE_INR else DELIVERY_FEE_INR
    order = {
        "order_id": store.next_id("ORD"),
        "items": lines,
        "customer_name": customer_name,
        "phone": phone,
        "delivery_address": delivery_address,
        "delivery_date": day.isoformat(),
        "delivery_slot": f"{delivery_slot} ({DELIVERY_SLOTS[delivery_slot]})",
        "card_message": card_message,
        "subtotal_inr": subtotal,
        "delivery_fee_inr": delivery_fee,
        "total_inr": subtotal + delivery_fee,
        "payment": "cash or UPI on delivery",
        "status": "placed",
    }
    records = store.load()
    records.append(order)
    store.save(records)
    return {"confirmed": True, "order": order}


def find_orders(phone: str) -> dict:
    return {"orders": [o for o in store.load() if o["phone"] == phone and o["status"] == "placed"]}


def cancel_order(order_id: str) -> dict:
    records = store.load()
    for o in records:
        if o["order_id"] == order_id and o["status"] == "placed":
            o["status"] = "cancelled"
            store.save(records)
            return {"cancelled": True, "order_id": order_id}
    raise ValueError(f"No active order with id '{order_id}'.")


# ---------- tool schemas sent to Claude ----------

def _schema(properties: dict) -> dict:
    return {
        "type": "object",
        "properties": properties,
        "required": list(properties),
        "additionalProperties": False,
    }


TOOLS = [
    {
        "name": "list_products",
        "description": "List the flower catalogue with product ids, prices, stock left and delivery charges.",
        "strict": True,
        "input_schema": _schema({}),
    },
    {
        "name": "get_delivery_slots",
        "description": "Get the delivery slots still open on a date.",
        "strict": True,
        "input_schema": _schema({"date": {"type": "string", "description": "Date in YYYY-MM-DD format."}}),
    },
    {
        "name": "place_order",
        "description": "Place a flower order for delivery. Only call once the customer has chosen items "
                       "and given name, phone, address, delivery date, slot and card message.",
        "strict": True,
        "input_schema": _schema({
            "items": {
                "type": "array",
                "items": _schema({
                    "product_id": {"type": "string", "description": "Product id from list_products, e.g. P1."},
                    "quantity": {"type": "integer"},
                }),
            },
            "customer_name": {"type": "string"},
            "phone": {"type": "string"},
            "delivery_address": {"type": "string"},
            "delivery_date": {"type": "string", "description": "Date in YYYY-MM-DD format."},
            "delivery_slot": {"type": "string", "enum": list(DELIVERY_SLOTS)},
            "card_message": {"type": "string", "description": "Message for the gift card; empty string for none."},
        }),
    },
    {
        "name": "find_orders",
        "description": "Find a customer's active orders by phone number.",
        "strict": True,
        "input_schema": _schema({"phone": {"type": "string"}}),
    },
    {
        "name": "cancel_order",
        "description": "Cancel an active order by its id (from find_orders).",
        "strict": True,
        "input_schema": _schema({"order_id": {"type": "string"}}),
    },
]

SYSTEM_PROMPT = f"""You are the ordering assistant for Petal & Stem flower shop, talking to a customer in a text console.

Today is {date.today():%A, %Y-%m-%d}. We deliver every day in three slots: {", ".join(f"{k} {v}" for k, v in DELIVERY_SLOTS.items())}. Same-day delivery needs 2 hours' notice. Orders can be scheduled up to {MAX_DAYS_AHEAD} days ahead. Payment is cash or UPI on delivery.

How to help:
- Use list_products for what we sell, prices and stock. Recommend flowers for the occasion if asked (birthday, anniversary, get well, sympathy...), but only from the catalogue. Never invent products, prices or order ids.
- Turn relative dates such as "tomorrow" or "this Saturday" into YYYY-MM-DD yourself, and check get_delivery_slots before offering a slot.
- Collect: items and quantities, customer name, phone, full delivery address, delivery date, slot, and a gift card message (or none). Ask for missing details one short question at a time.
- Before placing or cancelling an order, summarise it with the total. The console will then ask the customer to confirm, so you can call the tool once the details are complete.
- After placing an order, give the order id, delivery date and slot, and the total to pay.

Keep replies short and warm, plain text only (no markdown), because they are printed in a terminal."""

FLOWER_SHOP = Domain(
    name="Petal & Stem Flower Shop",
    greeting="Hi! Welcome to Petal & Stem. I can help you pick flowers and arrange delivery, or check an order. What's the occasion?",
    system_prompt=SYSTEM_PROMPT,
    tools=TOOLS,
    handlers={
        "list_products": list_products,
        "get_delivery_slots": get_delivery_slots,
        "place_order": place_order,
        "find_orders": find_orders,
        "cancel_order": cancel_order,
    },
    needs_confirmation={"place_order", "cancel_order"},
)
