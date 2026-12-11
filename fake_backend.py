"""
FAKE CLINIC BACKEND  (stands in for the real Node.js backend + database)

Key idea from the guide: the AI agents are NOT trusted.
Every rule (availability, prescriptions, prices, who owns what) is checked
HERE, in normal Python code. The agents can only *ask* for actions.

All data is synthetic and lives in memory (it resets when you restart).
Every function returns a dict:  {"ok": True, ...}  or  {"ok": False, "error": "CODE"}
"""

import json
import uuid
from datetime import datetime

# ----------------------------------------------------------------------------
# Synthetic data
# ----------------------------------------------------------------------------

DOCTORS = [
    {"id": "D1", "name": "Dr. Asha Rao",    "specialty": "cardiology",  "location": "Downtown"},
    {"id": "D2", "name": "Dr. Vikram Shah", "specialty": "cardiology",  "location": "Uptown"},
    {"id": "D3", "name": "Dr. Meera Iyer",  "specialty": "dermatology", "location": "Downtown"},
    {"id": "D4", "name": "Dr. Rohan Das",   "specialty": "general",     "location": "Uptown"},
]

# doctor_id -> list of free slots
SLOTS = {
    "D1": ["2026-12-14 10:00", "2026-12-14 14:30"],
    "D2": ["2026-12-15 09:00"],
    "D3": ["2026-12-14 11:00", "2026-12-16 16:00"],
    "D4": ["2026-12-14 09:30", "2026-12-14 12:00"],
}
CONSULTATION_FEE = 500  # same fee for every doctor, in rupees

CATALOG = [
    {"id": "M1", "name": "Paracetamol 500mg (strip of 10)", "type": "medicine",  "price": 30,  "stock": 50, "requires_prescription": False},
    {"id": "M2", "name": "Amoxicillin 250mg (strip of 10)", "type": "medicine",  "price": 120, "stock": 5,  "requires_prescription": True},
    {"id": "L1", "name": "Complete Blood Count (lab test)", "type": "lab_test",  "price": 400, "stock": 99, "requires_prescription": False},
    {"id": "M3", "name": "Vitamin D3 60K (4 capsules)",     "type": "medicine",  "price": 150, "stock": 0,  "requires_prescription": False},
]
TAX_RATE = 0.05

# Patients and the prescriptions they hold (patient_id -> list of item ids)
PATIENTS = {"P001": {"name": "Test Patient One"}, "P002": {"name": "Test Patient Two"}}
PRESCRIPTIONS = {"P001": ["M2"], "P002": []}

APPOINTMENTS = {}  # appointment_id -> record
ORDERS = {}        # order_id -> record
AUDIT_FILE = "audit.log"


def audit(patient_id, action, details):
    """Append-only audit trail of every consequential action (guide §6 rule 6)."""
    entry = {"time": datetime.now().isoformat(timespec="seconds"),
             "patient": patient_id, "action": action, "details": details}
    with open(AUDIT_FILE, "a") as f:
        f.write(json.dumps(entry) + "\n")


# ----------------------------------------------------------------------------
# Appointment API
# ----------------------------------------------------------------------------

def search_doctors(specialty=None, location=None):
    results = [d for d in DOCTORS
               if (not specialty or d["specialty"] == specialty.lower())
               and (not location or d["location"].lower() == location.lower())]
    return {"ok": True, "doctors": results}


def get_available_slots(doctor_id):
    if doctor_id not in SLOTS:
        return {"ok": False, "error": "VALIDATION_ERROR", "message": "Unknown doctor"}
    return {"ok": True, "doctor_id": doctor_id, "slots": SLOTS[doctor_id], "fee": CONSULTATION_FEE}


def create_appointment(patient_id, doctor_id, slot, patient_confirmed):
    if patient_id not in PATIENTS:
        return {"ok": False, "error": "NOT_AUTHORIZED"}
    if not patient_confirmed:
        return {"ok": False, "error": "CONFIRMATION_REQUIRED"}
    # Re-check availability right before committing (guide §6 rule 2)
    if slot not in SLOTS.get(doctor_id, []):
        return {"ok": False, "error": "SLOT_NO_LONGER_AVAILABLE"}

    SLOTS[doctor_id].remove(slot)
    appt_id = "APT-" + uuid.uuid4().hex[:6].upper()
    doctor = next(d for d in DOCTORS if d["id"] == doctor_id)
    APPOINTMENTS[appt_id] = {"id": appt_id, "patient_id": patient_id, "doctor_id": doctor_id,
                             "doctor": doctor["name"], "location": doctor["location"],
                             "slot": slot, "status": "booked"}
    audit(patient_id, "create_appointment", APPOINTMENTS[appt_id])
    return {"ok": True, "appointment": APPOINTMENTS[appt_id]}


def get_my_appointments(patient_id):
    # Ownership check: a patient only ever sees their own records
    return {"ok": True, "appointments": [a for a in APPOINTMENTS.values() if a["patient_id"] == patient_id]}


def _own_booked_appointment(patient_id, appointment_id):
    appt = APPOINTMENTS.get(appointment_id)
    if appt is None or appt["patient_id"] != patient_id or appt["status"] != "booked":
        return None
    return appt


def reschedule_appointment(patient_id, appointment_id, new_slot, patient_confirmed):
    if not patient_confirmed:
        return {"ok": False, "error": "CONFIRMATION_REQUIRED"}
    appt = _own_booked_appointment(patient_id, appointment_id)  # ownership check
    if appt is None:
        return {"ok": False, "error": "NOT_FOUND"}
    free = SLOTS[appt["doctor_id"]]
    if new_slot not in free:
        return {"ok": False, "error": "SLOT_NO_LONGER_AVAILABLE"}

    free.remove(new_slot)
    free.append(appt["slot"])  # the old slot becomes free again
    appt["slot"] = new_slot
    audit(patient_id, "reschedule_appointment", appt)
    return {"ok": True, "appointment": appt}


def cancel_appointment(patient_id, appointment_id, patient_confirmed):
    if not patient_confirmed:
        return {"ok": False, "error": "CONFIRMATION_REQUIRED"}
    appt = _own_booked_appointment(patient_id, appointment_id)  # ownership check
    if appt is None:
        return {"ok": False, "error": "NOT_FOUND"}

    appt["status"] = "cancelled"
    SLOTS[appt["doctor_id"]].append(appt["slot"])
    audit(patient_id, "cancel_appointment", appt)
    return {"ok": True, "appointment": appt}


# ----------------------------------------------------------------------------
# Order API
# ----------------------------------------------------------------------------

def search_catalog(query):
    words = query.lower().split()
    results = [item for item in CATALOG if any(w in item["name"].lower() for w in words)]
    return {"ok": True, "items": results}


def verify_prescription(patient_id, item_id):
    item = next((i for i in CATALOG if i["id"] == item_id), None)
    if item is None:
        return {"ok": False, "error": "VALIDATION_ERROR", "message": "Unknown item"}
    if not item["requires_prescription"]:
        return {"ok": True, "prescription_needed": False}
    if item_id in PRESCRIPTIONS.get(patient_id, []):
        return {"ok": True, "prescription_needed": True, "prescription_valid": True}
    return {"ok": False, "error": "PRESCRIPTION_REQUIRED"}


def calculate_order_total(item_id, quantity):
    item = next((i for i in CATALOG if i["id"] == item_id), None)
    if item is None or quantity < 1:
        return {"ok": False, "error": "VALIDATION_ERROR"}
    subtotal = item["price"] * quantity
    tax = round(subtotal * TAX_RATE, 2)
    return {"ok": True, "item": item["name"], "quantity": quantity,
            "subtotal": subtotal, "tax": tax, "total": subtotal + tax}


def create_order(patient_id, item_id, quantity, patient_confirmed):
    if patient_id not in PATIENTS:
        return {"ok": False, "error": "NOT_AUTHORIZED"}
    if not patient_confirmed:
        return {"ok": False, "error": "CONFIRMATION_REQUIRED"}
    item = next((i for i in CATALOG if i["id"] == item_id), None)
    if item is None or quantity < 1:
        return {"ok": False, "error": "VALIDATION_ERROR"}
    # The backend re-checks the rules itself; it never trusts the agent's word
    if item["requires_prescription"] and item_id not in PRESCRIPTIONS.get(patient_id, []):
        return {"ok": False, "error": "PRESCRIPTION_REQUIRED"}
    if item["stock"] < quantity:
        return {"ok": False, "error": "ITEM_UNAVAILABLE", "in_stock": item["stock"]}

    item["stock"] -= quantity
    total = calculate_order_total(item_id, quantity)["total"]
    order_id = "ORD-" + uuid.uuid4().hex[:6].upper()
    ORDERS[order_id] = {"id": order_id, "patient_id": patient_id, "item": item["name"],
                        "quantity": quantity, "total": total, "status": "placed"}
    audit(patient_id, "create_order", ORDERS[order_id])
    return {"ok": True, "order": ORDERS[order_id]}


def get_order_status(patient_id, order_id):
    order = ORDERS.get(order_id)
    if order is None or order["patient_id"] != patient_id:  # ownership check
        return {"ok": False, "error": "NOT_FOUND"}
    return {"ok": True, "order": order}


# ----------------------------------------------------------------------------
# General
# ----------------------------------------------------------------------------

def request_human_handoff(patient_id, reason):
    ticket = "HUM-" + uuid.uuid4().hex[:6].upper()
    audit(patient_id, "human_handoff", {"ticket": ticket, "reason": reason})
    return {"ok": True, "ticket": ticket, "message": "A staff member will contact the patient."}
