"""INTELLIGENCE LAYER
Deterministic logic that sits around the LLM:
  1. route()               which business a message is about (clinic / florist / both / unclear)
  2. triage()              emergency detection - enforced in code, the LLM cannot override it
  3. parse_when()          "next Tuesday evening" -> real date / time
  4. suggest_specialty()   symptoms -> which doctor to see
  5. rank_slots()          best appointment slots for this patient
  6. recommend_bouquets()  best bouquets for occasion / budget / colours, with substitutes
  7. validate_*()          business rules: double-booking, hours, stock, lead time, delivery area
  8. *_profile()           personalization from history
No LLM calls here: it is fast, free, testable and predictable.
"""
import re
from collections import Counter
from datetime import date, datetime, time, timedelta

import db
from config import now

DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
MONTHS = {m: i + 1 for i, m in enumerate(
    ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"])}

# ============================================================================
# 1. Router
# ============================================================================
CLINIC_SIGNALS = ["doctor", "dr.", "appointment", "clinic", "checkup", "check-up", "check up",
                  "consult", "symptom", "prescription", "specialist", "physician", "sick",
                  "patient", "cardiolog", "dermatolog", "pediatric", "orthop", "ent ",
                  "gynec", "vaccin", "blood test", "medicine"]
FLORIST_SIGNALS = ["flower", "bouquet", "rose", "lily", "lilies", "orchid", "tulip", "sunflower",
                   "florist", "peon", "carnation", "gerbera", "marigold", "hydrangea",
                   "arrangement", "garland", "wreath", "anniversary", "valentine", "card message"]


def _signals(text: str, words: list[str]) -> list[str]:
    t = f" {text.lower()} "
    return [w.strip() for w in words if re.search(r"(?<![a-z])" + re.escape(w), t)]


def route(text: str) -> dict:
    t = text.lower()
    clinic = _signals(text, CLINIC_SIGNALS)
    for r in db.read("symptom_specialty_map"):
        if re.search(r"(?<![a-z])" + re.escape(r["keyword"]), t) and r["keyword"] not in clinic:
            clinic.append(r["keyword"])
    florist = _signals(text, FLORIST_SIGNALS)
    if clinic and florist:
        domain = "both"
    elif clinic:
        domain = "clinic"
    elif florist:
        domain = "florist"
    else:
        domain = "unclear"
    return {"domain": domain, "clinic_signals": clinic[:5], "florist_signals": florist[:5]}


# ============================================================================
# 2. Emergency triage (safety rule enforced in code)
# ============================================================================
NEGATIONS = {"no", "not", "without", "never", "denies", "don't", "dont", "didn't", "no,"}

EMERGENCY_MESSAGE = (
    "This sounds like it could be a medical emergency. Please don't wait for an appointment: "
    "call 112 (or 108 for an ambulance) or go to the nearest emergency room right now.\n\n"
    "If this is not happening right now (for example, a follow-up for something that has "
    "already been treated), tell me and I can book a regular appointment."
)


def _negated(t: str, idx: int) -> bool:
    before = t[:idx].split()[-3:]          # look only at the 3 words before the symptom
    return any(w.strip(",.") in NEGATIONS for w in before)


def triage(text: str) -> dict:
    t = text.lower().replace("’", "'")
    hits = []
    for r in db.read("symptom_specialty_map"):
        if r["emergency"] != "yes":
            continue
        i = t.find(r["keyword"])
        if i >= 0 and not _negated(t, i):
            hits.append(r["keyword"])
    return {"emergency": bool(hits), "matched": hits}


# ============================================================================
# 3. Understanding dates and times
# ============================================================================
def time_of_day(hhmm: str) -> str:
    h = int(hhmm[:2])
    return "morning" if h < 12 else "afternoon" if h < 16 else "evening"


def parse_when(text: str, ref: datetime | None = None) -> dict:
    ref = ref or now()
    today = ref.date()
    t = text.lower().strip()
    d: date | None = None

    if m := re.search(r"\b(\d{4})-(\d{2})-(\d{2})\b", t):
        d = date(int(m[1]), int(m[2]), int(m[3]))
    elif "day after tomorrow" in t:
        d = today + timedelta(days=2)
    elif "tomorrow" in t:
        d = today + timedelta(days=1)
    elif "today" in t or "tonight" in t:
        d = today
    elif m := re.search(r"\bin (\d+) (day|week)s?\b", t):
        d = today + timedelta(days=int(m[1]) * (7 if m[2] == "week" else 1))
    elif m := (re.search(r"\b(\d{1,2})(?:st|nd|rd|th)?\s+(" + "|".join(MONTHS) + r")[a-z]*\b", t)
               or re.search(r"\b(" + "|".join(MONTHS) + r")[a-z]*\s+(\d{1,2})(?:st|nd|rd|th)?\b", t)):
        day_s, mon_s = (m[1], m[2]) if m[1].isdigit() else (m[2], m[1])
        d = date(today.year, MONTHS[mon_s[:3]], int(day_s))
        if d < today:
            d = d.replace(year=today.year + 1)
    elif m := re.search(r"\b(\d{1,2})/(\d{1,2})(?:/(\d{2,4}))?\b", t):   # DD/MM(/YYYY)
        y = int(m[3]) if m[3] else today.year
        y = y + 2000 if y < 100 else y
        d = date(y, int(m[2]), int(m[1]))
    elif m := re.search(r"\b(next|this|coming)?\s*(" + "|".join(WEEKDAYS) + r")\b", t):
        ahead = (WEEKDAYS.index(m[2]) - today.weekday()) % 7
        if ahead == 0 and m[1] != "this":
            ahead = 7
        d = today + timedelta(days=ahead)
    elif "next week" in t:
        d = today + timedelta(days=7 - today.weekday())

    tm = None
    if m := re.search(r"\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b", t):
        h = int(m[1]) % 12 + (12 if m[3] == "pm" else 0)
        tm = f"{h:02d}:{int(m[2] or 0):02d}"
    elif m := re.search(r"\b([01]?\d|2[0-3]):([0-5]\d)\b", t):
        tm = f"{int(m[1]):02d}:{m[2]}"
    elif "noon" in t:
        tm = "12:00"

    tod = next((w for w in ("morning", "afternoon", "evening") if w in t), None)
    if tod is None and "night" in t:
        tod = "evening"
    if tod is None and tm:
        tod = time_of_day(tm)

    return {
        "date": d.isoformat() if d else None,
        "weekday": d.strftime("%A") if d else None,
        "time": tm,
        "time_of_day": tod,
        "understood": bool(d or tm or tod),
    }


# ============================================================================
# 4. Symptoms -> specialty
# ============================================================================
def age_from_dob(dob: str) -> int | None:
    try:
        b = date.fromisoformat(dob)
    except (ValueError, TypeError):
        return None
    today = now().date()
    return today.year - b.year - ((today.month, today.day) < (b.month, b.day))


def suggest_specialty(symptoms: str, age: int | None = None) -> list[dict]:
    t = symptoms.lower()
    counts: Counter = Counter()
    matched: dict[str, list] = {}
    for r in db.read("symptom_specialty_map"):
        if r["emergency"] == "yes":
            continue
        if re.search(r"(?<![a-z])" + re.escape(r["keyword"]), t):
            counts[r["specialty"]] += 1
            matched.setdefault(r["specialty"], []).append(r["keyword"])
    ranked = [s for s, _ in counts.most_common()]
    if age is not None and age < 14:
        ranked = ["Pediatrics"] + [s for s in ranked if s != "Pediatrics"]
        matched.setdefault("Pediatrics", []).append(f"patient is {age} years old")
    if not ranked:
        ranked = ["General Physician"]
        matched["General Physician"] = ["no specific match - start with a general physician"]
    return [{"specialty": s, "matched": matched.get(s, [])} for s in ranked]


# ============================================================================
# 5. Clinic schedule + slot ranking
# ============================================================================
def _hhmm(s: str) -> time:
    h, m = map(int, s.split(":"))
    return time(h, m)


def slots_for(doctor: dict, day: date) -> list[str]:
    """All slot start times a doctor offers on a given day (ignores existing bookings)."""
    if DAY_NAMES[day.weekday()] not in doctor["working_days"].split(";"):
        return []
    t = datetime.combine(day, _hhmm(doctor["start_time"]))
    end = datetime.combine(day, _hhmm(doctor["end_time"]))
    step = timedelta(minutes=int(doctor["slot_minutes"]))
    out = []
    while t + step <= end:
        out.append(t.strftime("%H:%M"))
        t += step
    return out


def rank_slots(slots: list[dict], preferred_time_of_day: str | None = None,
               preferred_time: str | None = None, preferred_doctor: str | None = None) -> list[dict]:
    ref = now()

    def mins(hhmm):
        return int(hhmm[:2]) * 60 + int(hhmm[3:])

    for s in slots:
        dt = datetime.fromisoformat(f"{s['date']}T{s['time']}")
        score = -(dt - ref).total_seconds() / 86400       # sooner is better (-1 per day)
        why = []
        if preferred_time_of_day and time_of_day(s["time"]) == preferred_time_of_day:
            score += 5
            why.append(f"{preferred_time_of_day} as preferred")
        if preferred_time:
            diff = abs(mins(s["time"]) - mins(preferred_time))
            if diff <= 60:
                score += 6 - diff / 15
                why.append(f"close to {preferred_time}")
        if preferred_doctor and s["doctor_id"] == preferred_doctor:
            score += 3
            why.append("patient's usual doctor")
        if (dt - ref) < timedelta(days=1):
            why.append("soonest available")
        s["score"] = round(score, 2)
        s["why"] = ", ".join(why) or "earliest match"
    return sorted(slots, key=lambda s: s["score"], reverse=True)


def validate_appointment(patient_id: str, doctor_id: str, day_str: str, time_str: str,
                         exclude_id: str | None = None) -> list[str]:
    doctor = db.get("doctors", "doctor_id", doctor_id)
    if not doctor:
        return [f"Unknown doctor {doctor_id}."]
    problems = []
    if not db.get("patients", "patient_id", patient_id):
        problems.append(f"Unknown patient {patient_id}.")
    try:
        day = date.fromisoformat(day_str)
        _hhmm(time_str)
    except ValueError:
        return ["Date must be YYYY-MM-DD and time HH:MM."]
    when = datetime.combine(day, _hhmm(time_str))
    if when < now() + timedelta(minutes=30):
        problems.append("That time is in the past or less than 30 minutes away.")
    if when > now() + timedelta(days=60):
        problems.append("Appointments can only be booked up to 60 days ahead.")
    valid = slots_for(doctor, day)
    if not valid:
        problems.append(f"{doctor['name']} does not work on {day:%A}s "
                        f"(works {doctor['working_days'].replace(';', ', ')}).")
    elif time_str not in valid:
        problems.append(f"{time_str} is not a valid slot. {doctor['name']} sees patients "
                        f"{doctor['start_time']}-{doctor['end_time']} in "
                        f"{doctor['slot_minutes']}-minute slots.")
    for a in db.read("appointments"):
        if a["appointment_id"] == exclude_id or a["status"] != "booked":
            continue
        if a["date"] == day_str and a["time"] == time_str:
            if a["doctor_id"] == doctor_id:
                problems.append("That slot is already booked.")
            elif a["patient_id"] == patient_id:
                problems.append("The patient already has another appointment at that time.")
    return problems


# ============================================================================
# 6. Florist: stock, recommendations, substitutes, order validation
# ============================================================================
DELIVERY_SLOTS = {"morning": ("09:00", "12:00"), "afternoon": ("12:00", "16:00"),
                  "evening": ("16:00", "20:00")}
LOOSE_FLOWER_PREP_HOURS = 1
DELIVERY_TRAVEL_HOURS = 1


def _norm(s: str) -> str:
    return re.sub(r"[^a-z]+", "_", s.lower().replace("'", "")).strip("_")


def recipe(bouquet: dict) -> dict[str, int]:
    """'F01:12;F11:5' -> {'F01': 12, 'F11': 5}"""
    return {p.split(":")[0]: int(p.split(":")[1]) for p in bouquet["flowers_used"].split(";") if p}


def parse_items(s: str) -> list[tuple[str, int]]:
    """'B01x1;F01x6' -> [('B01', 1), ('F01', 6)]"""
    return [(p.split("x")[0], int(p.split("x")[1])) for p in s.split(";") if p]


def format_items(items: list[dict]) -> str:
    return ";".join(f"{i['item_id'].upper()}x{int(i['qty'])}" for i in items)


def stems_needed(items: list[dict]) -> Counter:
    need: Counter = Counter()
    bouquets = {b["bouquet_id"]: b for b in db.read("bouquets")}
    for it in items:
        iid, qty = it["item_id"].upper(), int(it["qty"])
        if iid in bouquets:
            for fid, n in recipe(bouquets[iid]).items():
                need[fid] += n * qty
        else:
            need[iid] += qty
    return need


def stock_problems(items: list[dict]) -> list[str]:
    flowers = {f["flower_id"]: f for f in db.read("flowers")}
    out = []
    for fid, n in stems_needed(items).items():
        f = flowers.get(fid)
        if not f:
            out.append(f"Unknown flower {fid}.")
        elif n > int(f["stock"]):
            out.append(f"{f['name']}: need {n} stems, only {f['stock']} in stock.")
    return out


def substitutes(flower_id: str, k: int = 3) -> list[dict]:
    flowers = db.read("flowers")
    target = next((f for f in flowers if f["flower_id"] == flower_id), None)
    if not target:
        return []
    tags = set(target["occasion_tags"].split(";"))
    scored = []
    for f in flowers:
        if f["flower_id"] == flower_id or int(f["stock"]) <= 0 or "filler" in f["occasion_tags"]:
            continue
        score = 3 * (f["color"] == target["color"]) + 2 * len(tags & set(f["occasion_tags"].split(";")))
        score -= abs(float(f["price_per_stem"]) - float(target["price_per_stem"])) / 50
        scored.append((score, f))
    scored.sort(key=lambda x: x[0], reverse=True)
    return [{"flower_id": f["flower_id"], "name": f["name"], "color": f["color"],
             "price_per_stem": f["price_per_stem"], "stock": f["stock"]} for _, f in scored[:k]]


def bouquet_availability(bouquet: dict, qty: int = 1) -> tuple[bool, list[str]]:
    flowers = {f["flower_id"]: f for f in db.read("flowers")}
    missing = [fid for fid, n in recipe(bouquet).items() if int(flowers[fid]["stock"]) < n * qty]
    return (not missing, missing)


def recommend_bouquets(occasion: str | None = None, budget: float | None = None,
                       colors: list[str] | None = None, preferences: str = "", k: int = 3) -> dict:
    occ = _norm(occasion) if occasion else None
    colors = [c.lower() for c in (colors or [])]
    flowers = {f["flower_id"]: f for f in db.read("flowers")}
    pref = preferences.lower()
    results = []
    for b in db.read("bouquets"):
        score, why = 0.0, []
        b_occ = b["occasions"].split(";")
        if occ and any(occ in o or o in occ for o in b_occ):
            score += 5
            why.append(f"made for {occasion}")
        color_hits = [c for c in colors if c in b["colors"]]
        if color_hits:
            score += 3 * len(color_hits)
            why.append(f"{'/'.join(color_hits)} colours")
        price = float(b["price"])
        if budget:
            if price <= budget:
                score += 4
                why.append("within budget")
            else:
                score -= (price - budget) / 200
                why.append(f"₹{price - budget:.0f} over budget")
        flower_names = " ".join(flowers[f]["name"].lower() for f in recipe(b))
        if pref and any(w in flower_names or w in b["colors"] for w in re.findall(r"[a-z]{4,}", pref)):
            score += 2
            why.append("matches past preferences")
        ok, missing = bouquet_availability(b)
        results.append({
            "bouquet_id": b["bouquet_id"], "name": b["name"], "price": price,
            "colors": b["colors"], "occasions": b["occasions"], "prep_hours": b["prep_hours"],
            "description": b["description"], "score": round(score, 2), "why": ", ".join(why),
            "available": ok,
            "missing_flowers": [flowers[m]["name"] for m in missing],
            "substitutes": {flowers[m]["name"]: substitutes(m) for m in missing},
        })
    results.sort(key=lambda r: r["score"], reverse=True)
    available = [r for r in results if r["available"]][:k]
    for r in available:
        r.pop("substitutes")
        r.pop("missing_flowers")
    unavailable = [r for r in results if not r["available"] and r["score"] >= 5][:2]
    return {"recommendations": available, "matching_but_out_of_stock": unavailable}


def lookup_item(item_id: str) -> dict | None:
    iid = item_id.upper()
    if iid.startswith("B"):
        b = db.get("bouquets", "bouquet_id", iid)
        return b and {"item_id": iid, "name": b["name"], "unit_price": float(b["price"]),
                      "prep_hours": int(b["prep_hours"]), "kind": "bouquet"}
    f = db.get("flowers", "flower_id", iid)
    return f and {"item_id": iid, "name": f["name"], "unit_price": float(f["price_per_stem"]),
                  "prep_hours": LOOSE_FLOWER_PREP_HOURS, "kind": "flower stems"}


def validate_order(items: list[dict], delivery_type: str, delivery_date: str, slot: str,
                   pincode: str | None = None, check_stock: bool = True) -> tuple[list[str], dict]:
    problems: list[str] = []
    lines, prep = [], 0
    if not items:
        problems.append("The order has no items.")
    for it in items:
        info = lookup_item(it.get("item_id", ""))
        qty = int(it.get("qty", 1))
        if not info:
            problems.append(f"Unknown item {it.get('item_id')}.")
            continue
        if qty < 1:
            problems.append(f"Quantity for {info['name']} must be at least 1.")
        prep = max(prep, info["prep_hours"])
        lines.append({**info, "qty": qty, "line_total": info["unit_price"] * qty})

    try:
        day = date.fromisoformat(delivery_date)
    except (ValueError, TypeError):
        return problems + ["Delivery date must be YYYY-MM-DD."], {}
    if slot not in DELIVERY_SLOTS:
        return problems + [f"Slot must be one of {', '.join(DELIVERY_SLOTS)}."], {}
    if day > now().date() + timedelta(days=30):
        problems.append("Orders can be placed up to 30 days ahead.")

    is_delivery = delivery_type == "delivery"
    earliest = now() + timedelta(hours=prep + (DELIVERY_TRAVEL_HOURS if is_delivery else 0))
    slot_end = datetime.combine(day, _hhmm(DELIVERY_SLOTS[slot][1]))
    if earliest > slot_end - timedelta(hours=1):
        problems.append(
            f"Not enough time: this order needs {prep}h preparation"
            f"{' + 1h delivery' if is_delivery else ''}. Earliest possible is "
            f"{earliest:%a %d %b %H:%M}; choose a later slot or day.")

    fee = 0
    if is_delivery:
        zone = db.get("delivery_zones", "pincode", str(pincode or ""))
        if not zone:
            areas = ", ".join(f"{z['pincode']} {z['area']}" for z in db.read("delivery_zones"))
            problems.append(f"We don't deliver to pincode {pincode}. Pickup is available. "
                            f"Delivery areas: {areas}.")
        else:
            fee = int(zone["delivery_fee"])
            if day == now().date() and zone["same_day_allowed"] != "yes":
                problems.append(f"Same-day delivery isn't available in {zone['area']}; "
                                f"earliest is tomorrow.")
    elif delivery_type != "pickup":
        problems.append("delivery_type must be 'delivery' or 'pickup'.")

    if check_stock and lines:
        problems += stock_problems(items)

    item_total = sum(l["line_total"] for l in lines)
    quote = {"lines": [{k: l[k] for k in ("item_id", "name", "qty", "unit_price", "line_total")}
                       for l in lines],
             "item_total": item_total, "delivery_fee": fee, "total": item_total + fee,
             "prep_hours": prep, "slot_window": "-".join(DELIVERY_SLOTS[slot])}
    return problems, quote


# ============================================================================
# 7. Personalization
# ============================================================================
def _linked(phone: str, table: str, key: str) -> str | None:
    other = db.get(table, "phone", phone)
    return other[key] if other else None


def patient_profile(patient_id: str) -> dict | None:
    p = db.get("patients", "patient_id", patient_id)
    if not p:
        return None
    doctors = {d["doctor_id"]: d for d in db.read("doctors")}
    appts = sorted(db.find("appointments", patient_id=patient_id), key=lambda a: (a["date"], a["time"]))
    done = [a for a in appts if a["status"] == "completed"]
    upcoming = [a for a in appts if a["status"] == "booked"]
    usual = Counter(a["doctor_id"] for a in done).most_common(1)
    usual_doc = p["preferred_doctor"] or (usual[0][0] if usual else "")
    times = Counter(time_of_day(a["time"]) for a in done).most_common(1)

    def brief(a):
        d = doctors.get(a["doctor_id"], {})
        return {"appointment_id": a["appointment_id"], "date": a["date"], "time": a["time"],
                "doctor": d.get("name"), "specialty": d.get("specialty"), "reason": a["reason"]}

    return {
        "patient_id": p["patient_id"], "name": p["name"], "age": age_from_dob(p["dob"]),
        "usual_doctor": {"doctor_id": usual_doc, "name": doctors[usual_doc]["name"]} if usual_doc in doctors else None,
        "preferred_time": p["preferred_time"] or (times[0][0] if times else None),
        "medical_notes": p["notes"],
        "total_visits": len(done), "missed_appointments": sum(a["status"] == "no_show" for a in appts),
        "last_visit": brief(done[-1]) if done else None,
        "upcoming": [brief(a) for a in upcoming],
        "also_florist_customer": _linked(p["phone"], "customers", "customer_id"),
    }


def customer_profile(customer_id: str) -> dict | None:
    c = db.get("customers", "customer_id", customer_id)
    if not c:
        return None
    orders = sorted(db.find("orders", customer_id=customer_id), key=lambda o: o["delivery_date"])
    real = [o for o in orders if o["status"] != "cancelled"]
    items = Counter(iid for o in real for iid, _ in parse_items(o["items"]))
    names = {b["bouquet_id"]: b["name"] for b in db.read("bouquets")}
    names.update({f["flower_id"]: f["name"] for f in db.read("flowers")})
    return {
        "customer_id": c["customer_id"], "name": c["name"],
        "saved_address": {"address": c["address"], "pincode": c["pincode"]},
        "preferences": c["preferences"],
        "total_orders": len(real),
        "favourite_items": [names.get(i, i) for i, _ in items.most_common(3)],
        "past_occasions": sorted({o["occasion"] for o in real if o["occasion"]}),
        "last_order": ({k: orders[-1][k] for k in ("order_id", "items", "delivery_date", "occasion", "status")}
                       if orders else None),
        "open_orders": [o["order_id"] for o in orders if o["status"] in ("confirmed", "preparing", "out_for_delivery")],
        "also_clinic_patient": _linked(c["phone"], "patients", "patient_id"),
    }
