"""Florist tools: catalogue, recommendations, delivery checks, orders."""
from datetime import date, datetime, timedelta

import actions
import db
import intelligence as intel
from config import now

ITEMS_SCHEMA = {"type": "array", "items": {"type": "object", "properties": {
    "item_id": {"type": "string", "description": "Bouquet id (B..) or flower id (F.. = loose stems)"},
    "qty": {"type": "integer"}}, "required": ["item_id", "qty"]}}

TOOLS = [
    {
        "name": "search_catalog",
        "description": "Search bouquets and loose flowers by text, occasion, colour or max price. "
                       "Shows price and whether each is in stock.",
        "input_schema": {"type": "object", "properties": {
            "query": {"type": "string"}, "occasion": {"type": "string"},
            "color": {"type": "string"}, "max_price": {"type": "number"}}},
    },
    {
        "name": "recommend_bouquet",
        "description": "Best bouquets for an occasion, budget and colours, personalised with the "
                       "customer's history. Also returns matching bouquets that are out of stock, "
                       "with substitute flowers.",
        "input_schema": {"type": "object", "properties": {
            "occasion": {"type": "string"}, "budget": {"type": "number"},
            "colors": {"type": "array", "items": {"type": "string"}},
            "customer_id": {"type": "string"}}},
    },
    {
        "name": "check_delivery",
        "description": "Check whether items can be ready for a delivery/pickup date and slot, "
                       "whether the pincode is served, and the price quote including delivery fee.",
        "input_schema": {"type": "object", "properties": {
            "items": ITEMS_SCHEMA,
            "delivery_type": {"type": "string", "enum": ["delivery", "pickup"]},
            "delivery_date": {"type": "string", "description": "YYYY-MM-DD"},
            "slot": {"type": "string", "enum": ["morning", "afternoon", "evening"]},
            "pincode": {"type": "string"}},
            "required": ["items", "delivery_type", "delivery_date", "slot"]},
    },
    {
        "name": "create_order",
        "description": "Propose a flower order. Returns a summary with the total to confirm; "
                       "nothing is saved until confirm_action.",
        "input_schema": {"type": "object", "properties": {
            "customer_id": {"type": "string"}, "items": ITEMS_SCHEMA,
            "delivery_type": {"type": "string", "enum": ["delivery", "pickup"]},
            "delivery_date": {"type": "string"},
            "slot": {"type": "string", "enum": ["morning", "afternoon", "evening"]},
            "address": {"type": "string"}, "pincode": {"type": "string"},
            "recipient_name": {"type": "string"},
            "card_message": {"type": "string"}, "occasion": {"type": "string"}},
            "required": ["customer_id", "items", "delivery_type", "delivery_date", "slot"]},
    },
    {
        "name": "modify_order",
        "description": "Propose changing date, slot, address or card message of a confirmed "
                       "order. Needs confirm_action.",
        "input_schema": {"type": "object", "properties": {
            "order_id": {"type": "string"}, "delivery_date": {"type": "string"},
            "slot": {"type": "string", "enum": ["morning", "afternoon", "evening"]},
            "address": {"type": "string"}, "pincode": {"type": "string"},
            "card_message": {"type": "string"}}, "required": ["order_id"]},
    },
    {
        "name": "cancel_order",
        "description": "Propose cancelling an order (only before preparation starts). "
                       "Needs confirm_action.",
        "input_schema": {"type": "object", "properties": {"order_id": {"type": "string"}},
                         "required": ["order_id"]},
    },
    {
        "name": "track_order",
        "description": "Status of an order, or of all a customer's recent orders.",
        "input_schema": {"type": "object", "properties": {
            "order_id": {"type": "string"}, "customer_id": {"type": "string"}}},
    },
]


def search_catalog(session, query=None, occasion=None, color=None, max_price=None):
    q = (query or "").lower()
    occ = intel._norm(occasion) if occasion else None
    flowers = {f["flower_id"]: f for f in db.read("flowers")}
    out_b, out_f = [], []
    for b in db.read("bouquets"):
        names = " ".join(flowers[f]["name"].lower() for f in intel.recipe(b))
        text = f"{b['name']} {b['description']} {names}".lower()
        if q and not any(w in text for w in q.split()):
            continue
        if occ and not any(occ in o or o in occ for o in b["occasions"].split(";")):
            continue
        if color and color.lower() not in b["colors"]:
            continue
        if max_price and float(b["price"]) > max_price:
            continue
        ok, missing = intel.bouquet_availability(b)
        out_b.append({"bouquet_id": b["bouquet_id"], "name": b["name"], "price": float(b["price"]),
                      "colors": b["colors"], "in_stock": ok,
                      "missing": [flowers[m]["name"] for m in missing]})
    for f in flowers.values():
        text = f"{f['name']} {f['color']}".lower()
        if q and not any(w.rstrip("s") in text for w in q.split()):
            continue
        if occ and not any(occ in o or o in occ for o in f["occasion_tags"].split(";")):
            continue
        if color and color.lower() != f["color"]:
            continue
        item = {"flower_id": f["flower_id"], "name": f["name"], "price_per_stem": float(f["price_per_stem"]),
                "stock": int(f["stock"])}
        if int(f["stock"]) == 0:
            item["substitutes"] = intel.substitutes(f["flower_id"])
        out_f.append(item)
    return {"bouquets": out_b[:8], "loose_flowers": out_f[:8]}


def recommend_bouquet(session, occasion=None, budget=None, colors=None, customer_id=None):
    prefs = ""
    if customer_id:
        c = db.get("customers", "customer_id", customer_id.upper())
        prof = intel.customer_profile(customer_id.upper()) if c else None
        if prof:
            prefs = f"{prof['preferences']} {' '.join(prof['favourite_items'])}"
    return intel.recommend_bouquets(occasion, budget, colors, prefs)


def check_delivery(session, items, delivery_type, delivery_date, slot, pincode=None):
    problems, quote = intel.validate_order(items, delivery_type, delivery_date, slot, pincode)
    return {"ok": not problems, "problems": problems, "quote": quote}


def create_order(session, customer_id, items, delivery_type, delivery_date, slot,
                 address=None, pincode=None, recipient_name=None, card_message="", occasion=""):
    c = db.get("customers", "customer_id", customer_id.upper())
    if not c:
        return {"status": "invalid", "problems": [f"Unknown customer {customer_id}."]}
    if delivery_type == "delivery":
        address = address or c["address"]
        pincode = pincode or c["pincode"]
        if not address or not pincode:
            return {"status": "invalid", "problems": ["Delivery needs an address and pincode."]}
    problems, quote = intel.validate_order(items, delivery_type, delivery_date, slot, pincode)
    if problems:
        return {"status": "invalid", "problems": problems}
    args = {"customer_id": c["customer_id"], "items": items, "delivery_type": delivery_type,
            "delivery_date": delivery_date, "slot": slot,
            "address": address if delivery_type == "delivery" else "Pickup at shop",
            "pincode": pincode or "", "recipient_name": recipient_name or c["name"],
            "card_message": card_message or "", "occasion": occasion or "", "quote": quote}
    summary = {"action": "Place flower order", "customer": c["name"],
               "items": [f"{l['qty']} x {l['name']} (₹{l['line_total']:.0f})" for l in quote["lines"]],
               "delivery": f"{delivery_type} on {date.fromisoformat(delivery_date):%A %d %B}, "
                           f"{slot} ({quote['slot_window']})",
               "address": args["address"], "recipient": args["recipient_name"],
               "card_message": card_message or "(none)",
               "delivery_fee": f"₹{quote['delivery_fee']}", "total": f"₹{quote['total']:.0f}"}
    return actions.propose(session, "create_order", args, summary)


def _editable(o):
    if o["status"] != "confirmed":
        return f"Order is {o['status']} and can no longer be changed."
    start = datetime.fromisoformat(f"{o['delivery_date']}T{intel.DELIVERY_SLOTS[o['delivery_slot']][0]}")
    prep = max(intel.lookup_item(i)["prep_hours"] for i, _ in intel.parse_items(o["items"]))
    if now() > start - timedelta(hours=prep + 1):
        return "Preparation has started, so the order can no longer be changed or cancelled."
    return None


def modify_order(session, order_id, delivery_date=None, slot=None, address=None, pincode=None,
                 card_message=None):
    o = db.get("orders", "order_id", order_id.upper())
    if not o:
        return {"status": "invalid", "problems": [f"No order {order_id}."]}
    if err := _editable(o):
        return {"status": "invalid", "problems": [err]}
    items = [{"item_id": i, "qty": q} for i, q in intel.parse_items(o["items"])]
    new = {"delivery_date": delivery_date or o["delivery_date"], "delivery_slot": slot or o["delivery_slot"],
           "address": address or o["address"], "pincode": pincode or o["pincode"],
           "card_message": o["card_message"] if card_message is None else card_message}
    # stock is already reserved for this order, so don't re-check it
    problems, quote = intel.validate_order(items, o["delivery_type"], new["delivery_date"],
                                           new["delivery_slot"], new["pincode"], check_stock=False)
    if problems:
        return {"status": "invalid", "problems": problems}
    new["delivery_fee"] = quote["delivery_fee"]
    new["total"] = float(o["item_total"]) + quote["delivery_fee"]
    changes = {k: v for k, v in new.items() if str(v) != str(o.get(k, ""))}
    if not changes:
        return {"status": "invalid", "problems": ["Nothing to change."]}
    summary = {"action": "Change order", "order_id": o["order_id"],
               "changes": {k: f"{o.get(k, '')} -> {v}" for k, v in changes.items()}}
    return actions.propose(session, "modify_order", {"order_id": o["order_id"], "changes": changes}, summary)


def cancel_order(session, order_id):
    o = db.get("orders", "order_id", order_id.upper())
    if not o:
        return {"status": "invalid", "problems": [f"No order {order_id}."]}
    if err := _editable(o):
        return {"status": "invalid", "problems": [err]}
    summary = {"action": "Cancel order", "order_id": o["order_id"], "items": o["items"],
               "delivery_date": o["delivery_date"], "refund": f"₹{float(o['total']):.0f} to original payment method"}
    return actions.propose(session, "cancel_order", {"order_id": o["order_id"]}, summary)


def track_order(session, order_id=None, customer_id=None):
    if order_id:
        o = db.get("orders", "order_id", order_id.upper())
        return o or {"error": f"No order {order_id}."}
    if customer_id:
        rows = sorted(db.find("orders", customer_id=customer_id.upper()),
                      key=lambda o: o["delivery_date"], reverse=True)
        return {"orders": rows[:5]}
    return {"error": "Give order_id or customer_id."}


# --------------------------------------------------------------------------- executors
def _adjust_stock(items, sign):
    need = intel.stems_needed(items)
    flowers = db.read("flowers")
    for f in flowers:
        if f["flower_id"] in need:
            f["stock"] = str(int(f["stock"]) + sign * need[f["flower_id"]])
    db.write("flowers", flowers)


@actions.executor("create_order")
def _exec_create(a):
    with db.lock:
        problems, quote = intel.validate_order(a["items"], a["delivery_type"], a["delivery_date"],
                                               a["slot"], a["pincode"])
        if problems:
            return {"status": "failed", "problems": problems}
        oid = db.next_id("orders", "order_id", "O", 4)
        _adjust_stock(a["items"], -1)        # reserve stock
        db.insert("orders", {
            "order_id": oid, "customer_id": a["customer_id"], "items": intel.format_items(a["items"]),
            "item_total": quote["item_total"], "delivery_fee": quote["delivery_fee"], "total": quote["total"],
            "delivery_type": a["delivery_type"], "delivery_date": a["delivery_date"],
            "delivery_slot": a["slot"], "address": a["address"], "pincode": a["pincode"],
            "recipient_name": a["recipient_name"], "card_message": a["card_message"],
            "occasion": a["occasion"], "status": "confirmed", "created_at": now().isoformat()})
    return {"status": "confirmed", "order_id": oid, "total": quote["total"]}


@actions.executor("modify_order")
def _exec_modify(a):
    db.update("orders", "order_id", a["order_id"], a["changes"])
    return {"status": "updated", "order_id": a["order_id"], "changes": a["changes"]}


@actions.executor("cancel_order")
def _exec_cancel(a):
    with db.lock:
        o = db.get("orders", "order_id", a["order_id"])
        if o["status"] == "cancelled":
            return {"status": "failed", "problems": ["Already cancelled."]}
        items = [{"item_id": i, "qty": q} for i, q in intel.parse_items(o["items"])]
        _adjust_stock(items, +1)             # release stock
        db.update("orders", "order_id", a["order_id"], {"status": "cancelled"})
    return {"status": "cancelled", "order_id": a["order_id"]}


HANDLERS = {"search_catalog": search_catalog, "recommend_bouquet": recommend_bouquet,
            "check_delivery": check_delivery, "create_order": create_order,
            "modify_order": modify_order, "cancel_order": cancel_order, "track_order": track_order}
