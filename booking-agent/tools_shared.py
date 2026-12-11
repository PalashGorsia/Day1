"""Tools used by both businesses: identify people, profiles, dates, confirmations."""
import re

import actions
import db
import intelligence as intel
from config import now

DOMAIN_TABLE = {"clinic": ("patients", "patient_id", "P", 3),
                "florist": ("customers", "customer_id", "C", 3)}

TOOLS = [
    {
        "name": "find_person",
        "description": "Find an existing patient (domain=clinic) or flower-shop customer "
                       "(domain=florist). Prefer phone; email or name also work. Name-only "
                       "matches must be confirmed with the user (ask for phone).",
        "input_schema": {"type": "object", "properties": {
            "domain": {"type": "string", "enum": ["clinic", "florist"]},
            "phone": {"type": "string"}, "email": {"type": "string"}, "name": {"type": "string"}},
            "required": ["domain"]},
    },
    {
        "name": "register_person",
        "description": "Create a new patient or customer when find_person found nothing. "
                       "Clinic needs name, phone, dob (YYYY-MM-DD). Florist needs name, phone "
                       "(address + pincode if they want delivery).",
        "input_schema": {"type": "object", "properties": {
            "domain": {"type": "string", "enum": ["clinic", "florist"]},
            "name": {"type": "string"}, "phone": {"type": "string"}, "email": {"type": "string"},
            "dob": {"type": "string"}, "address": {"type": "string"}, "pincode": {"type": "string"}},
            "required": ["domain", "name", "phone"]},
    },
    {
        "name": "get_profile",
        "description": "History and preferences for personalization: usual doctor, preferred "
                       "time, upcoming appointments (clinic) or favourite flowers, saved "
                       "address, past occasions, open orders (florist).",
        "input_schema": {"type": "object", "properties": {
            "domain": {"type": "string", "enum": ["clinic", "florist"]},
            "person_id": {"type": "string"}}, "required": ["domain", "person_id"]},
    },
    {
        "name": "parse_date",
        "description": "Convert natural language like 'next Tuesday evening', 'tomorrow 5pm', "
                       "'14 Feb' into an exact date (YYYY-MM-DD), time and time of day.",
        "input_schema": {"type": "object", "properties": {"text": {"type": "string"}},
                         "required": ["text"]},
    },
    {
        "name": "confirm_action",
        "description": "Execute a pending proposal (booking, order, change, cancellation) "
                       "AFTER the user has explicitly said yes to its summary.",
        "input_schema": {"type": "object", "properties": {"proposal_id": {"type": "string"}},
                         "required": ["proposal_id"]},
    },
    {
        "name": "discard_action",
        "description": "Drop a pending proposal the user declined or wants to change.",
        "input_schema": {"type": "object", "properties": {"proposal_id": {"type": "string"}},
                         "required": ["proposal_id"]},
    },
]


def find_person(session, domain, phone=None, email=None, name=None):
    table, key, _, _ = DOMAIN_TABLE[domain]
    rows = db.read(table)
    exact = True
    if phone:
        digits = re.sub(r"\D", "", phone)[-10:]
        hits = [r for r in rows if r["phone"][-10:] == digits]
    elif email:
        hits = [r for r in rows if r["email"].lower() == email.lower().strip()]
    elif name:
        exact = False
        hits = [r for r in rows if name.lower().strip() in r["name"].lower()]
    else:
        return {"error": "Give phone, email or name."}
    matches = [{key: r[key], "name": r["name"], "phone_last4": r["phone"][-4:]} for r in hits[:5]]
    out = {"matches": matches}
    if not matches:
        out["note"] = "No match. Offer to register them with register_person."
    elif not exact:
        out["note"] = "Matched by name only: confirm identity by asking for their phone number."
    return out


def register_person(session, domain, name, phone, email="", dob="", address="", pincode=""):
    table, key, prefix, width = DOMAIN_TABLE[domain]
    digits = re.sub(r"\D", "", phone)[-10:]
    if len(digits) != 10:
        return {"error": "Phone must have 10 digits."}
    existing = db.get(table, "phone", digits)
    if existing:
        return {"status": "already_registered", key: existing[key], "name": existing["name"]}
    if domain == "clinic" and intel.age_from_dob(dob) is None:
        return {"error": "Date of birth (YYYY-MM-DD) is required for patients."}
    with db.lock:
        pid = db.next_id(table, key, prefix, width)
        if domain == "clinic":
            row = {key: pid, "name": name, "phone": digits, "email": email, "dob": dob,
                   "preferred_doctor": "", "preferred_time": "", "notes": "",
                   "created_at": now().isoformat()}
        else:
            row = {key: pid, "name": name, "phone": digits, "email": email, "address": address,
                   "pincode": pincode, "preferences": "", "created_at": now().isoformat()}
        db.insert(table, row)
    return {"status": "registered", key: pid, "name": name}


def get_profile(session, domain, person_id):
    prof = (intel.patient_profile if domain == "clinic" else intel.customer_profile)(person_id.upper())
    return prof or {"error": f"No {domain} record {person_id}."}


def parse_date(session, text):
    return intel.parse_when(text)


def confirm_action(session, proposal_id):
    return actions.confirm(session, proposal_id)


def discard_action(session, proposal_id):
    return actions.discard(session, proposal_id)


HANDLERS = {"find_person": find_person, "register_person": register_person,
            "get_profile": get_profile, "parse_date": parse_date,
            "confirm_action": confirm_action, "discard_action": discard_action}
