"""Clinic tools: specialties, availability, book / reschedule / cancel, list."""
from datetime import date, timedelta

import actions
import db
import intelligence as intel
from config import now

TOOLS = [
    {
        "name": "suggest_specialty",
        "description": "Map the patient's symptoms or reason for visit to the right specialty "
                       "and list the doctors for it. Pass patient_id so children are routed "
                       "to Pediatrics.",
        "input_schema": {"type": "object", "properties": {
            "symptoms": {"type": "string"}, "patient_id": {"type": "string"}},
            "required": ["symptoms"]},
    },
    {
        "name": "find_available_slots",
        "description": "Open appointment slots, ranked for the patient (preferred time, usual "
                       "doctor, soonest). Filter by specialty or doctor_id and a date range "
                       "(defaults: next 7 days).",
        "input_schema": {"type": "object", "properties": {
            "specialty": {"type": "string"}, "doctor_id": {"type": "string"},
            "date_from": {"type": "string", "description": "YYYY-MM-DD"},
            "date_to": {"type": "string", "description": "YYYY-MM-DD"},
            "time_of_day": {"type": "string", "enum": ["morning", "afternoon", "evening"]},
            "preferred_time": {"type": "string", "description": "HH:MM"},
            "patient_id": {"type": "string"},
            "limit": {"type": "integer", "default": 6}}},
    },
    {
        "name": "book_appointment",
        "description": "Propose a new appointment. Returns a summary to confirm with the user; "
                       "nothing is saved until confirm_action.",
        "input_schema": {"type": "object", "properties": {
            "patient_id": {"type": "string"}, "doctor_id": {"type": "string"},
            "date": {"type": "string", "description": "YYYY-MM-DD"},
            "time": {"type": "string", "description": "HH:MM"},
            "reason": {"type": "string"}},
            "required": ["patient_id", "doctor_id", "date", "time", "reason"]},
    },
    {
        "name": "reschedule_appointment",
        "description": "Propose moving an existing appointment to a new date/time (optionally "
                       "another doctor). Needs confirm_action.",
        "input_schema": {"type": "object", "properties": {
            "appointment_id": {"type": "string"}, "new_date": {"type": "string"},
            "new_time": {"type": "string"}, "new_doctor_id": {"type": "string"}},
            "required": ["appointment_id", "new_date", "new_time"]},
    },
    {
        "name": "cancel_appointment",
        "description": "Propose cancelling an appointment. Needs confirm_action.",
        "input_schema": {"type": "object", "properties": {
            "appointment_id": {"type": "string"}, "reason": {"type": "string"}},
            "required": ["appointment_id"]},
    },
    {
        "name": "list_appointments",
        "description": "A patient's upcoming appointments (and past ones if include_past).",
        "input_schema": {"type": "object", "properties": {
            "patient_id": {"type": "string"}, "include_past": {"type": "boolean"}},
            "required": ["patient_id"]},
    },
]


def _doctors():
    return {d["doctor_id"]: d for d in db.read("doctors")}


def _doc_brief(d):
    return {"doctor_id": d["doctor_id"], "name": d["name"], "specialty": d["specialty"],
            "fee": int(d["fee"]), "working_days": d["working_days"].replace(";", ", "),
            "hours": f"{d['start_time']}-{d['end_time']}", "languages": d["languages"].replace(";", ", "),
            "rating": d["rating"]}


def suggest_specialty(session, symptoms, patient_id=None):
    age = None
    if patient_id:
        p = db.get("patients", "patient_id", patient_id.upper())
        age = intel.age_from_dob(p["dob"]) if p else None
    tri = intel.triage(symptoms)
    if tri["emergency"]:
        return {"emergency": True, "message": intel.EMERGENCY_MESSAGE}
    specs = intel.suggest_specialty(symptoms, age)
    docs = _doctors().values()
    for s in specs:
        s["doctors"] = [_doc_brief(d) for d in docs if d["specialty"] == s["specialty"]]
    return {"suggestions": specs,
            "note": "This only suggests which specialist to see; it is not a diagnosis."}


def find_available_slots(session, specialty=None, doctor_id=None, date_from=None, date_to=None,
                         time_of_day=None, preferred_time=None, patient_id=None, limit=6):
    doctors = list(_doctors().values())
    if doctor_id:
        doctors = [d for d in doctors if d["doctor_id"] == doctor_id.upper()]
    elif specialty:
        doctors = [d for d in doctors if d["specialty"].lower() == specialty.lower()]
    if not doctors:
        specs = sorted({d["specialty"] for d in _doctors().values()})
        return {"error": f"No doctors match. Specialties: {', '.join(specs)}."}

    start = date.fromisoformat(date_from) if date_from else now().date()
    end = date.fromisoformat(date_to) if date_to else start + timedelta(days=7)
    end = min(end, start + timedelta(days=14))

    patient = db.get("patients", "patient_id", patient_id.upper()) if patient_id else None
    booked = {(a["doctor_id"], a["date"], a["time"]) for a in db.read("appointments") if a["status"] == "booked"}
    mine = {(a["date"], a["time"]) for a in db.read("appointments")
            if patient and a["patient_id"] == patient["patient_id"] and a["status"] == "booked"}
    cutoff = now() + timedelta(minutes=30)

    slots = []
    day = start
    while day <= end:
        for d in doctors:
            for t in intel.slots_for(d, day):
                key = (d["doctor_id"], day.isoformat(), t)
                if key in booked or (day.isoformat(), t) in mine:
                    continue
                if f"{day.isoformat()}T{t}" < cutoff.strftime("%Y-%m-%dT%H:%M"):
                    continue
                if time_of_day and intel.time_of_day(t) != time_of_day:
                    continue
                slots.append({"doctor_id": d["doctor_id"], "doctor": d["name"],
                              "specialty": d["specialty"], "fee": int(d["fee"]),
                              "date": day.isoformat(), "day": f"{day:%a %d %b}", "time": t})
        day += timedelta(days=1)

    if not slots:
        return {"slots": [], "note": f"No open slots between {start} and {end}. Try a wider range "
                                     f"or another doctor/time of day."}
    ranked = intel.rank_slots(
        slots,
        preferred_time_of_day=time_of_day or (patient["preferred_time"] if patient else None) or None,
        preferred_time=preferred_time,
        preferred_doctor=patient["preferred_doctor"] if patient else None)
    return {"total_open": len(slots), "best": ranked[:limit]}


def _appt_summary(patient_id, doctor_id, day, t, reason, action):
    d = _doctors()[doctor_id]
    p = db.get("patients", "patient_id", patient_id)
    return {"action": action, "patient": p["name"] if p else patient_id, "doctor": d["name"],
            "specialty": d["specialty"], "date": f"{date.fromisoformat(day):%A %d %B %Y}",
            "time": t, "fee": f"₹{d['fee']}", "reason": reason}


def _alternatives(doctor_id, patient_id, day):
    alt = find_available_slots(None, doctor_id=doctor_id, patient_id=patient_id,
                               date_from=max(date.fromisoformat(day), now().date()).isoformat(), limit=3)
    return alt.get("best", [])


def book_appointment(session, patient_id, doctor_id, date, time, reason):
    patient_id, doctor_id = patient_id.upper(), doctor_id.upper()
    problems = intel.validate_appointment(patient_id, doctor_id, date, time)
    if problems:
        return {"status": "invalid", "problems": problems,
                "alternatives": _alternatives(doctor_id, patient_id, date) if "Unknown" not in problems[0] else []}
    args = {"patient_id": patient_id, "doctor_id": doctor_id, "date": date, "time": time, "reason": reason}
    return actions.propose(session, "book_appointment", args,
                           _appt_summary(patient_id, doctor_id, date, time, reason, "Book appointment"))


def reschedule_appointment(session, appointment_id, new_date, new_time, new_doctor_id=None):
    a = db.get("appointments", "appointment_id", appointment_id.upper())
    if not a:
        return {"status": "invalid", "problems": [f"No appointment {appointment_id}."]}
    if a["status"] != "booked":
        return {"status": "invalid", "problems": [f"Appointment is {a['status']}, cannot reschedule."]}
    doc = (new_doctor_id or a["doctor_id"]).upper()
    problems = intel.validate_appointment(a["patient_id"], doc, new_date, new_time, exclude_id=a["appointment_id"])
    if problems:
        return {"status": "invalid", "problems": problems,
                "alternatives": _alternatives(doc, a["patient_id"], new_date)}
    args = {"appointment_id": a["appointment_id"], "doctor_id": doc, "date": new_date, "time": new_time}
    summary = _appt_summary(a["patient_id"], doc, new_date, new_time, a["reason"], "Reschedule appointment")
    summary["from"] = f"{a['date']} {a['time']}"
    summary["appointment_id"] = a["appointment_id"]
    return actions.propose(session, "reschedule_appointment", args, summary)


def cancel_appointment(session, appointment_id, reason=""):
    a = db.get("appointments", "appointment_id", appointment_id.upper())
    if not a or a["status"] != "booked":
        return {"status": "invalid", "problems": [f"No active appointment {appointment_id}."]}
    summary = _appt_summary(a["patient_id"], a["doctor_id"], a["date"], a["time"], a["reason"],
                            "Cancel appointment")
    summary["appointment_id"] = a["appointment_id"]
    return actions.propose(session, "cancel_appointment",
                           {"appointment_id": a["appointment_id"], "reason": reason}, summary)


def list_appointments(session, patient_id, include_past=False):
    docs = _doctors()
    rows = sorted(db.find("appointments", patient_id=patient_id.upper()), key=lambda a: (a["date"], a["time"]))
    today = now().date().isoformat()
    if not include_past:
        rows = [a for a in rows if a["status"] == "booked" and a["date"] >= today]
    return {"appointments": [{**a, "doctor": docs[a["doctor_id"]]["name"],
                              "specialty": docs[a["doctor_id"]]["specialty"]} for a in rows]}


# --------------------------------------------------------------------------- executors
@actions.executor("book_appointment")
def _exec_book(a):
    with db.lock:   # re-check inside the lock: the slot may have been taken meanwhile
        problems = intel.validate_appointment(a["patient_id"], a["doctor_id"], a["date"], a["time"])
        if problems:
            return {"status": "failed", "problems": problems}
        aid = db.next_id("appointments", "appointment_id", "A", 4)
        db.insert("appointments", {"appointment_id": aid, **a, "status": "booked",
                                   "created_at": now().isoformat()})
    return {"status": "booked", "appointment_id": aid, **a}


@actions.executor("reschedule_appointment")
def _exec_reschedule(a):
    with db.lock:
        cur = db.get("appointments", "appointment_id", a["appointment_id"])
        problems = intel.validate_appointment(cur["patient_id"], a["doctor_id"], a["date"], a["time"],
                                              exclude_id=a["appointment_id"])
        if problems:
            return {"status": "failed", "problems": problems}
        db.update("appointments", "appointment_id", a["appointment_id"],
                  {"doctor_id": a["doctor_id"], "date": a["date"], "time": a["time"]})
    return {"status": "rescheduled", **a}


@actions.executor("cancel_appointment")
def _exec_cancel(a):
    db.update("appointments", "appointment_id", a["appointment_id"], {"status": "cancelled"})
    return {"status": "cancelled", "appointment_id": a["appointment_id"]}


HANDLERS = {"suggest_specialty": suggest_specialty, "find_available_slots": find_available_slots,
            "book_appointment": book_appointment, "reschedule_appointment": reschedule_appointment,
            "cancel_appointment": cancel_appointment, "list_appointments": list_appointments}
