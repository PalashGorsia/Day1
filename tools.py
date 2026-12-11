"""
Fake data + tools for the booking agent.

TOOLS = the agent's HANDS.
The LLM (brain) cannot see our data or change it by itself.
So it calls these functions to read real data and to take real actions
(book, cancel). The docstrings tell the LLM what each tool does.
"""

import datetime
from itertools import count

from agents import function_tool

# ======================= FAKE DATA (no database, just dicts) =======================

# Every doctor works the same time slots each day.
DOCTORS = {
    "Dr. Sharma": {"department": "General Medicine", "slots": ["09:00", "10:00", "11:00", "15:00"]},
    "Dr. Patel": {"department": "Dermatology", "slots": ["10:30", "12:00", "16:00"]},
    "Dr. Lee": {"department": "Pediatrics", "slots": ["09:30", "11:30", "14:00", "17:00"]},
}

# Price is per bouquet.
ITEMS = {
    "Roses": {"price": 25, "stock": 10},
    "Lilies": {"price": 30, "stock": 6},
    "Sunflowers": {"price": 18, "stock": 8},
    "Orchids": {"price": 40, "stock": 3},
    "Tulips": {"price": 35, "stock": 0},
}

FREE_SLOTS = {}    # (doctor, date) -> list of free times on that day
APPOINTMENTS = {}  # booking_id -> appointment details
ORDERS = {}        # order_id -> order details

clinic_ids = count(1001)   # gives CL-1001, CL-1002, ...
florist_ids = count(2001)  # gives FL-2001, FL-2002, ...


# ======================= SMALL HELPERS (not tools) =======================

def _find(name, options):
    """Match what the user typed ("dr patel", "rose") to a real key ("Dr. Patel", "Roses")."""
    query = name.lower().removeprefix("dr.").removeprefix("dr").strip()
    for key in options:
        clean_key = key.lower().removeprefix("dr.").strip()
        if query and (query in clean_key or clean_key in query):
            return key
    return None


def _date_problem(day):
    """Return an error message if the date is badly written or in the past, else None."""
    try:
        chosen = datetime.date.fromisoformat(day)
    except ValueError:
        return f"'{day}' is not a valid date. Use the format YYYY-MM-DD."
    today = datetime.date.today()
    if chosen < today:
        return f"{day} is in the past (today is {today}). Please choose today or a later date."
    return None


def _contact_problem(name, phone):
    """Return an error message if the name or phone number is missing/invalid, else None."""
    if not name.strip():
        return "The name is missing. Ask the user for it."
    if sum(ch.isdigit() for ch in phone) < 10:
        return f"'{phone}' does not look like a valid phone number (need at least 10 digits)."
    return None


def _free_slots(doctor, day):
    """Free slots for a doctor on a day. Starts as the doctor's full daily schedule."""
    return FREE_SLOTS.setdefault((doctor, day), list(DOCTORS[doctor]["slots"]))


def _stock_problem(item, quantity):
    """Return an error message (with alternatives) if we can't sell this quantity, else None."""
    if quantity < 1:
        return "Quantity must be at least 1."
    stock = ITEMS[item]["stock"]
    if quantity > stock:
        others = [name for name, info in ITEMS.items() if info["stock"] >= quantity and name != item]
        return (f"Not enough {item}: only {stock} in stock. "
                f"Items with at least {quantity} in stock: {', '.join(others) or 'none'}.")
    return None


# ======================= CLINIC TOOLS =======================

@function_tool
def list_doctors() -> str:
    """List all doctors at the clinic with their department."""
    return "\n".join(f"{name} - {info['department']}" for name, info in DOCTORS.items())


@function_tool
def check_slots(doctor: str, date: str) -> str:
    """Get the free appointment time slots for a doctor on a given date.

    Args:
        doctor: The doctor's name, for example "Dr. Sharma".
        date: The appointment date in YYYY-MM-DD format.
    """
    found = _find(doctor, DOCTORS)
    if not found:
        return f"Unknown doctor '{doctor}'. Our doctors are: {', '.join(DOCTORS)}."
    problem = _date_problem(date)
    if problem:
        return problem
    free = _free_slots(found, date)
    if not free:
        return f"{found} has no free slots on {date}. Try another date or another doctor."
    return f"Free slots for {found} on {date}: {', '.join(free)}"


@function_tool
def book_appointment(name: str, phone: str, doctor: str, date: str, time: str) -> str:
    """Book a doctor appointment. Only call this AFTER the user has said "yes" to the summary.

    Args:
        name: The patient's full name.
        phone: The patient's phone number.
        doctor: The doctor's name, for example "Dr. Sharma".
        date: The appointment date in YYYY-MM-DD format.
        time: A free time slot exactly as returned by check_slots, for example "10:00".
    """
    found = _find(doctor, DOCTORS)
    if not found:
        return f"Unknown doctor '{doctor}'. Our doctors are: {', '.join(DOCTORS)}."
    problem = _contact_problem(name, phone) or _date_problem(date)
    if problem:
        return problem
    free = _free_slots(found, date)
    if time not in free:
        return f"{time} is not free for {found} on {date}. Free slots: {', '.join(free) or 'none'}."

    free.remove(time)  # the slot is now taken
    booking_id = f"CL-{next(clinic_ids)}"
    APPOINTMENTS[booking_id] = {"name": name, "phone": phone, "doctor": found, "date": date, "time": time}
    return f"Booked. Booking ID: {booking_id} ({name} with {found} on {date} at {time})."


@function_tool
def cancel_appointment(booking_id: str) -> str:
    """Cancel a clinic appointment.

    Args:
        booking_id: The booking ID, for example "CL-1001".
    """
    booking_id = booking_id.strip().upper()
    booking = APPOINTMENTS.pop(booking_id, None)
    if not booking:
        return f"No appointment found with ID {booking_id}."
    free = _free_slots(booking["doctor"], booking["date"])
    free.append(booking["time"])  # the slot is free again
    free.sort()
    return f"Appointment {booking_id} has been cancelled."


# ======================= FLORIST TOOLS =======================

@function_tool
def list_items() -> str:
    """List all flower items with their price per bouquet and how many are in stock."""
    return "\n".join(
        f"{name} - ${info['price']} per bouquet - {info['stock']} in stock" for name, info in ITEMS.items()
    )


@function_tool
def check_stock(item: str, quantity: int) -> str:
    """Check whether a quantity of a flower item is available, and its total price.

    Args:
        item: The flower item, for example "Roses".
        quantity: How many bouquets the customer wants.
    """
    found = _find(item, ITEMS)
    if not found:
        return f"Unknown item '{item}'. We sell: {', '.join(ITEMS)}."
    problem = _stock_problem(found, quantity)
    if problem:
        return problem
    return f"Available: {quantity} x {found} = ${quantity * ITEMS[found]['price']} total."


@function_tool
def place_order(name: str, phone: str, item: str, quantity: int, date: str, address: str) -> str:
    """Place a flower order. Only call this AFTER the user has said "yes" to the summary.

    Args:
        name: The customer's full name.
        phone: The customer's phone number.
        item: The flower item, for example "Roses".
        quantity: How many bouquets.
        date: The delivery date in YYYY-MM-DD format.
        address: The full delivery address.
    """
    found = _find(item, ITEMS)
    if not found:
        return f"Unknown item '{item}'. We sell: {', '.join(ITEMS)}."
    if not address.strip():
        return "The delivery address is missing. Ask the user for it."
    problem = _contact_problem(name, phone) or _date_problem(date) or _stock_problem(found, quantity)
    if problem:
        return problem

    ITEMS[found]["stock"] -= quantity  # the stock goes down
    order_id = f"FL-{next(florist_ids)}"
    total = quantity * ITEMS[found]["price"]
    ORDERS[order_id] = {"name": name, "phone": phone, "item": found, "quantity": quantity,
                        "date": date, "address": address, "total": total}
    return f"Order placed. Order ID: {order_id} ({quantity} x {found}, ${total}, delivery on {date})."


@function_tool
def cancel_order(order_id: str) -> str:
    """Cancel a flower order.

    Args:
        order_id: The order ID, for example "FL-2001".
    """
    order_id = order_id.strip().upper()
    order = ORDERS.pop(order_id, None)
    if not order:
        return f"No order found with ID {order_id}."
    ITEMS[order["item"]]["stock"] += order["quantity"]  # put the flowers back in stock
    return f"Order {order_id} has been cancelled."
