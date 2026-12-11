"""Extracts structured booking/order parameters from conversational turns."""

import datetime
import re
from typing import Any, Dict, List, Optional, Tuple

from backend.database import DatabaseManager, DELIVERY_WINDOWS

WORD_NUMBERS = {
    "one": 1, "two": 2, "three": 3, "four": 4, "five": 5,
    "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10,
    "eleven": 11, "twelve": 12, "fifteen": 15, "twenty": 20,
}

MONTH_MAP = {
    "jan": 1, "january": 1, "feb": 2, "february": 2, "mar": 3, "march": 3,
    "apr": 4, "april": 4, "may": 5, "jun": 6, "june": 6,
    "jul": 7, "july": 7, "aug": 8, "august": 8, "sep": 9, "sept": 9, "september": 9,
    "oct": 10, "october": 10, "nov": 11, "november": 11, "dec": 12, "december": 12,
}

WEEKDAY_MAP = {
    "monday": 0, "tuesday": 1, "wednesday": 2, "thursday": 3,
    "friday": 4, "saturday": 5, "sunday": 6,
}

SPECIALTY_SYNONYMS = {
    "dentist": "Dentist",
    "dental": "Dentist",
    "teeth": "Dentist",
    "tooth": "Dentist",
    "dermatologist": "Dermatologist",
    "dermatology": "Dermatologist",
    "skin": "Dermatologist",
    "cardiologist": "Cardiologist",
    "cardiology": "Cardiologist",
    "heart": "Cardiologist",
    "general physician": "General Physician",
    "physician": "General Physician",
    "gp": "General Physician",
    "fever": "General Physician",
    "checkup": "General Physician",
}


def extract_date(text: str) -> Optional[str]:
    """Parse relative dates, ISO dates, or Month-Day expressions into YYYY-MM-DD."""
    today = datetime.date.today()
    lower = text.lower()

    if re.search(r"\bday after tomorrow\b", lower):
        return (today + datetime.timedelta(days=2)).isoformat()
    if re.search(r"\btomorrow\b|\btmrw\b", lower):
        return (today + datetime.timedelta(days=1)).isoformat()
    if re.search(r"\btoday\b", lower):
        return today.isoformat()
    if re.search(r"\byesterday\b", lower):
        return (today - datetime.timedelta(days=1)).isoformat()

    # ISO YYYY-MM-DD
    iso_m = re.search(r"\b(20\d{2})-(\d{1,2})-(\d{1,2})\b", text)
    if iso_m:
        y, m, d = int(iso_m.group(1)), int(iso_m.group(2)), int(iso_m.group(3))
        try:
            return datetime.date(y, m, d).isoformat()
        except ValueError:
            return f"{y:04d}-{m:02d}-{d:02d}"

    # Slash DD/MM/YYYY or MM/DD/YYYY (prefer YYYY at end)
    slash_m = re.search(r"\b(\d{1,2})/(\d{1,2})/(20\d{2})\b", text)
    if slash_m:
        a, b, y = int(slash_m.group(1)), int(slash_m.group(2)), int(slash_m.group(3))
        # Interpret as DD/MM/YYYY if first > 12, else MM/DD/YYYY if b > 12, else DD/MM
        if a > 12:
            m, d = b, a
        elif b > 12:
            m, d = a, b
        else:
            m, d = b, a
        try:
            return datetime.date(y, m, d).isoformat()
        except ValueError:
            pass

    # Month Name + Day ("Dec 12", "12 Dec", "December 12, 2026")
    month_pattern = "|".join(MONTH_MAP.keys())
    m1 = re.search(rf"\b({month_pattern})\s+(\d{{1,2}})(?:st|nd|rd|th)?(?:,?\s*(20\d{{2}}))?\b", lower)
    if m1:
        month = MONTH_MAP[m1.group(1)]
        day = int(m1.group(2))
        year = int(m1.group(3)) if m1.group(3) else today.year
        try:
            candidate = datetime.date(year, month, day)
            if not m1.group(3) and candidate < today:
                candidate = datetime.date(year + 1, month, day)
            return candidate.isoformat()
        except ValueError:
            pass

    m2 = re.search(rf"\b(\d{{1,2}})(?:st|nd|rd|th)?\s+({month_pattern})(?:,?\s*(20\d{{2}}))?\b", lower)
    if m2:
        day = int(m2.group(1))
        month = MONTH_MAP[m2.group(2)]
        year = int(m2.group(3)) if m2.group(3) else today.year
        try:
            candidate = datetime.date(year, month, day)
            if not m2.group(3) and candidate < today:
                candidate = datetime.date(year + 1, month, day)
            return candidate.isoformat()
        except ValueError:
            pass

    # Weekday ("Monday", "next Friday")
    for w_name, w_idx in WEEKDAY_MAP.items():
        if re.search(rf"\b(?:next\s+)?{w_name}\b", lower):
            delta = (w_idx - today.weekday()) % 7
            if delta == 0:
                delta = 7
            return (today + datetime.timedelta(days=delta)).isoformat()

    return None


def extract_time(text: str, allow_bare_hour: bool = False) -> Optional[str]:
    """Extract time in HH:MM 24-hour format."""
    lower = text.lower()

    # Pattern 1: explicit HH:MM with optional am/pm
    m = re.search(r"\b(\d{1,2}):(\d{2})\s*(am|pm)?\b", lower)
    if m:
        hour, minute, mer = int(m.group(1)), int(m.group(2)), m.group(3)
        if mer == "pm" and hour < 12:
            hour += 12
        elif mer == "am" and hour == 12:
            hour = 0
        elif mer is None and 1 <= hour <= 6:
            # Ambiguous clinic daytime hour like "2:00" or "4:00" -> 14:00 / 16:00
            hour += 12
        if 0 <= hour <= 23 and 0 <= minute <= 59:
            return f"{hour:02d}:{minute:02d}"

    # Pattern 2: hour + am/pm (e.g., "10am", "4 pm")
    m2 = re.search(r"\b(\d{1,2})\s*(am|pm)\b", lower)
    if m2:
        hour, mer = int(m2.group(1)), m2.group(2)
        if mer == "pm" and hour < 12:
            hour += 12
        elif mer == "am" and hour == 12:
            hour = 0
        if 0 <= hour <= 23:
            return f"{hour:02d}:00"

    # Pattern 3: bare hour when context specifically asks for slot_time ("10" or "14")
    if allow_bare_hour:
        m3 = re.fullmatch(r"\s*(\d{1,2})\s*", lower)
        if m3:
            hour = int(m3.group(1))
            if 1 <= hour <= 6:
                hour += 12
            if 0 <= hour <= 23:
                return f"{hour:02d}:00"

    return None


def extract_delivery_window(text: str) -> Optional[str]:
    """Map natural delivery window descriptions to canonical DELIVERY_WINDOWS strings."""
    lower = text.lower()
    for win in DELIVERY_WINDOWS:
        if win.lower() in lower:
            return win
    if re.search(r"\bmorning\b|\b09:00\b|\b9\s*am\b|\b10\s*am\b|\b11\s*am\b", lower):
        return DELIVERY_WINDOWS[0]
    if re.search(r"\bafternoon\b|\b1\s*pm\b|\b2\s*pm\b|\b3\s*pm\b|\b4\s*pm\b|\b13:00\b|\b14:00\b|\b15:00\b|\b16:00\b", lower):
        return DELIVERY_WINDOWS[1]
    if re.search(r"\bevening\b|\bnight\b|\b5\s*pm\b|\b6\s*pm\b|\b7\s*pm\b|\b17:00\b|\b18:00\b|\b19:00\b", lower):
        return DELIVERY_WINDOWS[2]
    return None


def extract_phone(text: str, expected: bool = False) -> Optional[str]:
    """Extract phone number from labeled phrases or standalone 7-15 digit strings."""
    labeled = re.search(
        r"(?:phone(?:\s*(?:no|number))?|mobile|contact(?:\s*(?:no|number))?|tel)\s*[:=\-]?\s*([+\d][\d\s\-().]{2,20})",
        text,
        re.IGNORECASE,
    )
    if labeled:
        candidate = labeled.group(1).strip().rstrip(".,;")
        # Trim trailing words if any leaked
        candidate = re.split(r"\s+(?:reason|address|note|for|on|at)\b", candidate, flags=re.IGNORECASE)[0].strip()
        return candidate

    # Standalone 7-15 digit phone pattern
    for m in re.finditer(r"(?:\+?\d[\d\s\-().]{5,18}\d)", text):
        raw = m.group(0).strip()
        digits = re.sub(r"\D", "", raw)
        # Skip ISO dates like 2026-12-12 (8 digits with dashes matching YYYY-MM-DD)
        if re.fullmatch(r"20\d{2}-\d{2}-\d{2}", raw):
            continue
        if 7 <= len(digits) <= 15:
            return raw

    if expected:
        cleaned = text.strip()
        if cleaned:
            return cleaned
    return None


def extract_doctor(text: str, db: DatabaseManager, expected: bool = False) -> Tuple[Optional[Dict[str, Any]], Optional[str], Optional[str]]:
    """Return (matched_doctor_row, matched_specialty, unknown_query)."""
    lower = text.lower()
    with db.connect() as conn:
        doctors = [dict(r) for r in conn.execute("SELECT * FROM doctors ORDER BY id").fetchall()]

    # Exact or partial doctor name match (full name, last name, or first name)
    for doc in doctors:
        d_name_lower = doc["name"].lower()
        clean_name = re.sub(r"^dr\.?\s+", "", d_name_lower)
        parts = clean_name.split()
        if d_name_lower in lower or clean_name in lower:
            return doc, doc["specialty"], None
        # Check last name or first name as whole word
        for part in parts:
            if len(part) >= 4 and re.search(rf"\b{re.escape(part)}\b", lower):
                return doc, doc["specialty"], None

    # Specialty match
    matched_specialty = None
    for kw, spec in SPECIALTY_SYNONYMS.items():
        if re.search(rf"\b{re.escape(kw)}\b", lower):
            matched_specialty = spec
            break
    if matched_specialty:
        matching_docs = [d for d in doctors if d["specialty"].lower() == matched_specialty.lower()]
        if len(matching_docs) == 1:
            return matching_docs[0], matched_specialty, None
        return None, matched_specialty, None

    # Unknown doctor or specialty explicitly mentioned
    dr_mention = re.search(r"\bdr\.?\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)", text)
    if dr_mention:
        return None, None, f"Dr. {dr_mention.group(1)}"

    unknown_spec = re.search(
        r"\b(neurologist|pediatrician|orthopedic|surgeon|ent|psychiatrist|gynecologist|ophthalmologist)\b",
        lower,
    )
    if unknown_spec:
        return None, None, unknown_spec.group(1)

    if expected and text.strip():
        return None, None, text.strip()

    return None, None, None


def extract_flower(text: str, db: DatabaseManager, expected: bool = False) -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
    """Return (matched_flower_row, unknown_query)."""
    lower = text.lower()
    with db.connect() as conn:
        flowers = [dict(r) for r in conn.execute("SELECT * FROM flowers ORDER BY id").fetchall()]

    # Check exact name first
    for fl in flowers:
        if fl["name"].lower() in lower:
            return fl, None

    # Token/stem matching against catalog flower names & colors
    keyword_aliases = [
        ("rose", "Red Roses Bouquet"),
        ("roses", "Red Roses Bouquet"),
        ("lily", "White Lilies Bouquet"),
        ("lilies", "White Lilies Bouquet"),
        ("tulip", "Mixed Tulip Arrangement"),
        ("tulips", "Mixed Tulip Arrangement"),
        ("sunflower", "Golden Sunflowers Bunch"),
        ("sunflowers", "Golden Sunflowers Bunch"),
        ("orchid", "Purple Orchid Pot"),
        ("orchids", "Purple Orchid Pot"),
        ("carnation", "Pink Carnations Bouquet"),
        ("carnations", "Pink Carnations Bouquet"),
    ]
    for kw, canonical in keyword_aliases:
        if re.search(rf"\b{re.escape(kw)}\b", lower):
            for fl in flowers:
                if fl["name"] == canonical:
                    return fl, None

    if expected and text.strip():
        # User answered flower prompt with something not in catalog
        return None, text.strip()

    # Check if user explicitly named an unsupported flower type
    other_fl = re.search(
        r"\b(hydrangeas?|dais(?:y|ies)|peon(?:y|ies)|lotus|marigolds?|jasmine|lavender)\b",
        lower,
    )
    if other_fl:
        return None, other_fl.group(1)

    return None, None


def extract_quantity(text: str, expected: bool = False) -> Optional[int]:
    """Extract requested flower quantity safely without grabbing dates or phones."""
    lower = text.lower()

    # Explicit quantity patterns
    patterns = [
        r"(?:quantity|qty|count)\s*[:=\-]?\s*(-?\d+)\b",
        r"\b(?:order|want|need|buy|get|send|make\s+it|change\s+(?:quantity\s+)?to|update\s+(?:quantity\s+)?to)\s+(-?\d+)\s*(?:bouquets?|bunches?|pots?|arrangements?|units?|red|white|pink|yellow|purple|mixed|roses?|lil(?:y|ies)|tulips?|sunflowers?|orchids?|carnations?)?\b",
        r"\b(-?\d+)\s+(?:bouquets?|bunches?|pots?|arrangements?|units?|red|white|pink|yellow|purple|mixed|roses?|lil(?:y|ies)|tulips?|sunflowers?|orchids?|carnations?)\b",
    ]
    for pat in patterns:
        m = re.search(pat, lower)
        if m:
            val = int(m.group(1))
            if val < 10000:  # avoid phone numbers
                return val

    # Word numbers near flower nouns
    word_pat = "|".join(WORD_NUMBERS.keys())
    wm = re.search(
        rf"\b({word_pat})\s+(?:bouquets?|bunches?|pots?|arrangements?|units?|red|white|pink|yellow|purple|mixed|roses?|lil(?:y|ies)|tulips?|sunflowers?|orchids?|carnations?)\b",
        lower,
    )
    if wm:
        return WORD_NUMBERS[wm.group(1)]

    if expected or re.fullmatch(r"\s*-?\d+\s*(?:units?|bouquets?)?\s*", lower):
        bare_num = re.fullmatch(r"\s*(-?\d+)\s*(?:units?|bouquets?)?\s*", lower)
        if bare_num:
            return int(bare_num.group(1))
        bare_word = re.fullmatch(rf"\s*({word_pat})\s*", lower)
        if bare_word:
            return WORD_NUMBERS[bare_word.group(1)]

    return None


def extract_name(text: str, expected: bool = False) -> Optional[str]:
    """Extract person's name from explicit phrases or direct answer."""
    ignore_names = {
        "tomorrow", "today", "a checkup", "checkup", "general consultation",
        "consultation", "dental cleaning", "annual wellness", "myself", "me",
        "flowers", "an appointment", "morning", "afternoon", "evening",
        "red roses", "white lilies", "purple orchids", "golden sunflowers",
        "pink carnations", "mixed tulip", "happy birthday", "happy anniversary",
    }
    patterns = [
        (r"(?:my\s+name\s+is|patient(?:\s+name)?\s*(?:is|:)|customer(?:\s+name)?\s*(?:is|:)|name\s*(?:is|:)|i\s+am|i'm)\s+([A-Za-z][A-Za-z .'-]{1,50}?)(?=\s*(?:,|\.|;|\bphone\b|\bmobile\b|\bcontact\b|\baddress\b|\bdeliver\b|\bon\b|\bat\b|\bfor\b|\breason\b|\bnote\b|\d{5,}|$))", re.IGNORECASE),
        (r"(?:book\s+for|appointment\s+for|order\s+for)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,2})(?=\s*(?:,|\.|;|\bphone\b|\bmobile\b|\bwith\b|\bon\b|\bat\b|\btomorrow\b|\btoday\b|\d{5,}|$))", 0),
        (r"\bfor\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,2})(?=\s*(?:,|\.|;|\bphone\b|\bmobile\b|\bwith\b|\bon\b|\bat\b|\btomorrow\b|\btoday\b|\d{5,}|$))", 0),
    ]
    for pat, flags in patterns:
        m = re.search(pat, text, flags)
        if m:
            candidate = re.sub(r"\s+", " ", m.group(1)).strip(" ,.;:-")
            if candidate.lower() not in ignore_names:
                return candidate

    if expected:
        # Handle comma-separated "Rahul Mehta, 9876543210"
        part = text.split(",")[0].strip()
        # Strip trailing phone if user wrote "Rahul Mehta 9876543210"
        part = re.sub(r"\b\+?\d[\d\s\-().]{5,}\d\b", "", part).strip(" ,.;:-")
        if part:
            return part
    return None


def extract_address(text: str, expected: bool = False) -> Optional[str]:
    """Extract delivery address from labeled clauses or direct reply."""
    labeled = re.search(
        r"(?:delivery\s+address|address|deliver\s+to|ship\s+to)\s*[:=\-]?\s*(.+?)(?=\s*(?:\bphone\b|\bmobile\b|\bcontact\b|\bnote\b|\bgift\s+note\b|\bcustomer\b|\bname\b|$))",
        text,
        re.IGNORECASE,
    )
    if labeled:
        addr = labeled.group(1).strip(" ,.;")
        if addr:
            return addr

    if expected:
        cleaned = text.strip()
        # If user wrote "Priya Singh, 9123456789, 42 MG Road Bengaluru", let multi-slot handle or keep
        if cleaned:
            return cleaned
    return None


def extract_reason(text: str) -> Optional[str]:
    m = re.search(r"(?:reason|issue|symptom|visit\s+for)\s*[:=\-]?\s*(.+?)(?=\s*(?:,|;|\bphone\b|\bname\b|$))", text, re.IGNORECASE)
    if m:
        return m.group(1).strip(" .")
    for symptom in ("fever", "toothache", "dental cleaning", "checkup", "skin rash", "chest pain", "follow-up"):
        if re.search(rf"\b{re.escape(symptom)}\b", text.lower()):
            return symptom.title()
    return None


def extract_gift_note(text: str) -> Optional[str]:
    m = re.search(r"(?:gift\s+note|note|card\s+message|message)\s*[:=\-]?\s*[\"']?(.+?)[\"']?$", text, re.IGNORECASE)
    if m:
        return m.group(1).strip()
    return None


def extract_slots(
    message: str,
    domain: Optional[str],
    db: DatabaseManager,
    expected_fields: Optional[List[str]] = None,
) -> Dict[str, Any]:
    """Extract domain-relevant slot updates from a user utterance."""
    expected = set(expected_fields or [])
    updates: Dict[str, Any] = {}

    extracted_date = extract_date(message)
    if extracted_date:
        if domain == "clinic":
            updates["slot_date"] = extracted_date
        elif domain == "florist":
            updates["delivery_date"] = extracted_date
        else:
            updates["_pending_date"] = extracted_date

    # Extract time / window
    extracted_time = extract_time(message, allow_bare_hour=("slot_time" in expected))
    if extracted_time:
        if domain == "clinic":
            updates["slot_time"] = extracted_time
        elif domain is None:
            updates["_pending_time"] = extracted_time

    if domain == "florist" or domain is None:
        win = extract_delivery_window(message)
        if win:
            if domain == "florist":
                updates["delivery_window"] = win
            else:
                updates["_pending_delivery_window"] = win

    if domain == "clinic":
        doc, spec, unknown_doc = extract_doctor(
            message, db, expected=("doctor_id" in expected and len(expected) == 1)
        )
        if doc:
            updates["doctor_id"] = doc["id"]
            updates["doctor_name"] = doc["name"]
            updates["specialty"] = doc["specialty"]
            updates.pop("unknown_doctor_query", None)
        elif spec:
            updates["specialty"] = spec
            updates["unknown_doctor_query"] = None
        elif unknown_doc:
            updates["unknown_doctor_query"] = unknown_doc

        reason = extract_reason(message)
        phone = extract_phone(
            message, expected=("patient_phone" in expected and len(expected) == 1)
        )
        if phone:
            updates["patient_phone"] = phone

        name = extract_name(
            message, expected=("patient_name" in expected and len(expected) == 1)
        )
        if not name and "patient_name" in expected and (
            (phone and "," in message)
            or not any(k in updates for k in ("doctor_id", "slot_date", "slot_time"))
        ):
            if phone and "," in message:
                before_phone, _, after_phone = message.partition(phone)
                before_clean = re.sub(
                    r"\b(?:phone|mobile|contact|tel)(?:\s*(?:no|number))?\s*[:=\-]?\s*$",
                    "",
                    before_phone,
                    flags=re.IGNORECASE,
                )
                before_parts = [p.strip(" .;-") for p in before_clean.split(",") if p.strip(" .;-")]
                after_parts = [p.strip(" .;-") for p in after_phone.split(",") if p.strip(" .;-")]
                if before_parts:
                    cand = before_parts[-1]
                    if re.fullmatch(r"[A-Za-z][A-Za-z .'-]{1,45}", cand):
                        name = cand
                    if not reason and after_parts:
                        reason = re.sub(r"^reason\s*[:=\-]?\s*", "", after_parts[0], flags=re.IGNORECASE).strip()
                elif after_parts:
                    cand = after_parts[0]
                    if re.fullmatch(r"[A-Za-z][A-Za-z .'-]{1,45}", cand):
                        name = cand
                    if not reason and len(after_parts) > 1:
                        reason = re.sub(r"^reason\s*[:=\-]?\s*", "", after_parts[1], flags=re.IGNORECASE).strip()
            else:
                # Support replies like "Rahul Mehta, phone 9876543210" or "shivam 9876543210 fever"
                stripped = message
                if phone:
                    stripped = stripped.replace(phone, " ")
                if reason:
                    stripped = re.sub(rf"\b{re.escape(reason)}\b", " ", stripped, flags=re.IGNORECASE)
                stripped = re.sub(
                    r"\b(?:phone|mobile|contact|tel|reason)(?:\s*(?:no|number))?\s*[:=\-]?\s*",
                    " ",
                    stripped,
                    flags=re.IGNORECASE,
                )
                stripped = re.sub(r"[,\s]+", " ", stripped).strip(" .;-")
                if stripped and re.fullmatch(r"[A-Za-z][A-Za-z .'-]{1,45}", stripped):
                    name = stripped
        if name:
            updates["patient_name"] = name

        if reason:
            updates["reason"] = reason

    elif domain == "florist":
        fl, unknown_fl = extract_flower(
            message, db, expected=("flower_id" in expected and len(expected) == 1)
        )
        if fl:
            updates["flower_id"] = fl["id"]
            updates["flower_name"] = fl["name"]
            updates["unknown_flower_query"] = None
        elif unknown_fl:
            updates["unknown_flower_query"] = unknown_fl

        qty = extract_quantity(
            message, expected=("quantity" in expected)
        )
        if qty is not None:
            updates["quantity"] = qty

        addr = extract_address(
            message, expected=("delivery_address" in expected and len(expected) == 1)
        )
        if addr:
            updates["delivery_address"] = addr

        phone = extract_phone(
            message, expected=("customer_phone" in expected and len(expected) == 1)
        )
        if phone:
            updates["customer_phone"] = phone

        name = extract_name(
            message, expected=("customer_name" in expected and len(expected) == 1)
        )
        note = extract_gift_note(message)
        if note:
            updates["gift_note"] = note

        # Support multi-field replies and all-in-one comma messages containing a phone number,
        # e.g. "Priya Singh, 9123456789, 42 MG Road, Bengaluru" or
        # "Order 2 Red Roses for tomorrow morning, Priya Singh, 9123456789, 42 MG Road, Bengaluru"
        street_markers = {
            "road", "rd", "street", "st", "avenue", "ave", "lane", "ln", "nagar",
            "block", "sector", "floor", "apt", "flat", "park", "layout", "colony",
        }
        domain_noise = {
            "order", "book", "roses", "rose", "lilies", "lily", "tulips", "tulip",
            "sunflowers", "sunflower", "orchids", "orchid", "carnations", "carnation",
            "bouquet", "morning", "afternoon", "evening", "today", "tomorrow",
        }
        if phone and "," in message and (not name or not addr):
            before_phone, _, after_phone = message.partition(phone)
            before_clean = re.sub(
                r"\b(?:phone|mobile|contact|tel)(?:\s*(?:no|number))?\s*[:=\-]?\s*$",
                "",
                before_phone,
                flags=re.IGNORECASE,
            )
            before_parts = [p.strip(" .;-") for p in before_clean.split(",") if p.strip(" .;-")]
            if not name and before_parts:
                cand = before_parts[-1]
                cand_words = set(cand.lower().split())
                if (
                    re.fullmatch(r"[A-Za-z][A-Za-z .'-]{1,45}", cand)
                    and len(cand.split()) <= 4
                    and not (cand_words & street_markers)
                    and not (cand_words & domain_noise)
                ):
                    name = cand

            after_clean = after_phone
            if note:
                after_clean = re.sub(
                    r"(?:gift\s+note|note|card\s+message|message)\s*[:=\-]?\s*.*$",
                    "",
                    after_clean,
                    flags=re.IGNORECASE,
                )
            after_parts = [p.strip(" .;-") for p in after_clean.split(",") if p.strip(" .;-")]
            if after_parts:
                if not name and not addr:
                    first = after_parts[0]
                    first_words = set(first.lower().split())
                    if (
                        re.fullmatch(r"[A-Za-z][A-Za-z .'-]{1,45}", first)
                        and len(first.split()) <= 4
                        and not (first_words & street_markers)
                        and len(after_parts) > 1
                    ):
                        name = first
                        after_parts = after_parts[1:]
                if not addr and after_parts:
                    cand_addr = ", ".join(after_parts).strip(" ,.;-")
                    if len(cand_addr) >= 5:
                        addr = cand_addr
        elif (
            (not name or not addr)
            and expected & {"customer_name", "delivery_address", "customer_phone"}
            and not any(k in updates for k in ("flower_id", "quantity", "delivery_date", "delivery_window"))
        ):
            remainder = message
            if phone:
                remainder = remainder.replace(phone, " ")
            remainder = re.sub(
                r"\b(?:phone|mobile|contact|tel)(?:\s*(?:no|number))?\s*[:=\-]?\s*",
                " ",
                remainder,
                flags=re.IGNORECASE,
            )
            if note:
                remainder = re.sub(r"(?:gift\s+note|note|card\s+message|message)\s*[:=\-]?\s*.*$", "", remainder, flags=re.IGNORECASE)
            parts = [p.strip(" .;-") for p in remainder.split(",") if p.strip(" .;-")]
            if parts:
                if not name and "customer_name" in expected:
                    first = parts[0]
                    first_words = set(first.lower().split())
                    if (
                        re.fullmatch(r"[A-Za-z][A-Za-z .'-]{1,45}", first)
                        and len(first.split()) <= 4
                        and not (first_words & street_markers)
                        and not (first_words & domain_noise)
                    ):
                        name = first
                        parts = parts[1:]
                if not addr and "delivery_address" in expected and parts:
                    candidate_addr = ", ".join(parts).strip()
                    if len(candidate_addr) >= 5:
                        addr = candidate_addr

        if addr:
            updates["delivery_address"] = addr
        if name:
            updates["customer_name"] = name

    return updates
