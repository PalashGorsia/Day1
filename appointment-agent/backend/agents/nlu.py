"""Lightweight rule-based language understanding used ONLY by the mock LLM.

With a real LLM (Claude), language understanding is done by the model itself.
"""
from __future__ import annotations

import re
from datetime import date, timedelta
from typing import Optional

WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
_WD_ALIASES = {"mon": 0, "tue": 1, "tues": 1, "wed": 2, "thu": 3, "thur": 3, "thurs": 3, "fri": 4, "sat": 5, "sun": 6}
MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]
MONTH_RE = (r"(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|"
            r"sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)")

SERVICE_PATTERNS = [
    (r"cardio|heart|chest pain|blood pressure|\bbp\b|\becg\b", "clinic", "svc-cardiology"),
    (r"derma|skin|rash|acne|hair ?fall|eczema", "clinic", "svc-dermatology"),
    (r"dentist|dental|teeth|tooth|toothache", "clinic", "svc-dental"),
    (r"general physician|\bgp\b|physician|fever|\bcold\b|cough|general check|family doctor|general practitioner",
     "clinic", "svc-general"),
    (r"wedding|bridal|marriage|mandap", "florist", "svc-wedding"),
    (r"bouquet", "florist", "svc-bouquet"),
    (r"arrangement|centre ?piece|center ?piece", "florist", "svc-arrangement"),
    (r"\bevent|birthday|party|corporate|anniversary decor", "florist", "svc-event"),
]
CLINIC_WORDS = r"doctor|\bdr\b|clinic|medical|hospital|patient|check-?up|physician"
FLORIST_WORDS = r"flower|florist|floral|\bdecor"


def detect_service(text: str) -> Optional[tuple[str, str]]:
    t = text.lower()
    for pattern, business, service_id in SERVICE_PATTERNS:
        if re.search(pattern, t):
            return business, service_id
    return None


def detect_business(text: str) -> Optional[str]:
    svc = detect_service(text)
    if svc:
        return svc[0]
    t = text.lower()
    if re.search(FLORIST_WORDS, t):
        return "florist"
    if re.search(CLINIC_WORDS, t):
        return "clinic"
    return None


def detect_intent(text: str) -> Optional[str]:
    t = text.lower()
    if re.search(r"\bcancel", t):
        return "cancel"
    if re.search(r"reschedul|postpone|prepone|move (my|the|it|that)|shift (my|the|it)|"
                 r"change (my|the) (appointment|booking|slot|date|time)", t):
        return "reschedule"
    if re.search(r"status|check (my|on my|the) (booking|appointment)|find my|look ?up|existing (booking|appointment)|"
                 r"my (booking|appointment) (details|status)|details (of|for) my|do i have|"
                 r"what('?s| is) my (booking|appointment)|identify|which booking|when is my|\bbk-\w+", t):
        return "status"
    if re.search(r"\bbook|appointment|schedule|consult|\bneed\b|\bwant\b|looking for|find (a|me)|available|\bslot", t):
        return "book"
    return None


def strong_book_intent(text: str) -> bool:
    return bool(re.search(r"\bbook (a|an|another|new|me)\b|new appointment|another appointment", text.lower()))


def parse_booking_ref(text: str) -> Optional[str]:
    m = re.search(r"\b(bk-[a-z0-9]{4,8})\b", text, re.I)
    return m.group(1).upper() if m else None


def parse_phone(text: str) -> Optional[str]:
    for m in re.finditer(r"(?<![\w-])(\+?\d[\d\s-]{8,15}\d)(?![\w-])", text):
        if re.fullmatch(r"\d{4}-\d{2}-\d{2}", m.group(1).strip()):
            continue
        digits = re.sub(r"\D", "", m.group(1))
        if digits.startswith("91") and len(digits) == 12:
            digits = digits[2:]
        if 10 <= len(digits) <= 13:
            return digits
    return None


def parse_email(text: str) -> Optional[str]:
    m = re.search(r"[\w.+-]+@[\w-]+\.[\w.]+", text)
    return m.group(0) if m else None


_NAME_STOP = {"and", "my", "phone", "number", "mobile", "email", "contact", "is", "here", "please", "with", "from", "i", "im"}
_NOT_NAMES = {"yes", "no", "ok", "okay", "sure", "thanks", "thank", "hello", "hi", "tomorrow", "today", "morning",
              "afternoon", "evening", "book", "cancel", "reschedule", "please", "confirm", "the", "a", "option"}


def _clean_name(words: list[str]) -> Optional[str]:
    out = []
    for w in words:
        if w.lower() in _NAME_STOP:
            break
        out.append(w)
    out = [w for w in out if re.fullmatch(r"[A-Za-z][A-Za-z'.-]*", w)]
    if not out or out[0].lower() in _NOT_NAMES or len(out) > 4:
        return None
    return " ".join(w if not w.islower() else w.capitalize() for w in out)


def parse_name(text: str, asked_for_name: bool = False) -> Optional[str]:
    m = re.search(r"(?:my name is|name is|name's|name:)\s+([A-Za-z][A-Za-z' .-]{1,60})", text, re.I)
    if m:
        return _clean_name(re.split(r"[\s,]+", m.group(1).strip()))
    m = re.search(r"\b(?:i am|i'm|this is)\s+([A-Z][a-z'-]+(?:\s+[A-Z][a-z'-]+){0,3})", text)
    if m:
        return _clean_name(m.group(1).split())
    if asked_for_name:
        stripped = re.sub(r"[\w.+-]+@[\w-]+\.[\w.]+|\+?\d[\d\s-]{6,}\d", " ", text)
        stripped = re.sub(r"\b(it'?s|its|name|is|my|phone|number|mobile|and)\b", " ", stripped, flags=re.I)
        filler = {"new", "here", "hi", "hello", "i'm", "im", "i", "am", "a", "customer", "patient", "sure", "ok"}
        for segment in re.split(r"[.,;:\n!]+", stripped):
            parts = [p for p in segment.split() if p]
            if (1 <= len(parts) <= 4 and all(re.fullmatch(r"[A-Za-z][A-Za-z'-]*", p) for p in parts)
                    and not any(p.lower() in filler for p in parts)):
                name = _clean_name(parts)
                if name:
                    return name
    return None


def parse_time(text: str) -> Optional[str]:
    t = text.lower()
    m = re.search(r"\b(\d{1,2}):(\d{2})\s*(a\.?m\.?|p\.?m\.?)?", t)
    if m:
        h, mi, ap = int(m.group(1)), int(m.group(2)), (m.group(3) or "").replace(".", "")
    else:
        m = re.search(r"\b(\d{1,2})\s*(a\.?m\.?|p\.?m\.?)(?![a-z])", t)
        if m:
            h, mi, ap = int(m.group(1)), 0, m.group(2).replace(".", "")
        else:
            m = re.search(r"\b(?:at|@|around|by)\s+(\d{1,2})\b(?!\s*(?:st|nd|rd|th|/|-|\d|:|days?))", t)
            if m:
                h, mi, ap = int(m.group(1)), 0, ""
                if 1 <= h <= 7:
                    ap = "pm"
            elif re.search(r"\bnoon\b", t):
                return "12:00"
            else:
                return None
    if ap == "pm" and h < 12:
        h += 12
    if ap == "am" and h == 12:
        h = 0
    if 0 <= h < 24 and 0 <= mi < 60:
        return f"{h:02d}:{mi:02d}"
    return None


def parse_time_of_day(text: str) -> Optional[str]:
    t = text.lower()
    for tod in ("morning", "afternoon", "evening"):
        if tod in t:
            return tod
    return None


def parse_date(text: str, today: date) -> Optional[str]:
    t = text.lower()
    m = re.search(r"\b(\d{4})-(\d{2})-(\d{2})\b", t)
    if m:
        try:
            return date(int(m.group(1)), int(m.group(2)), int(m.group(3))).isoformat()
        except ValueError:
            return None
    if "day after tomorrow" in t:
        return (today + timedelta(days=2)).isoformat()
    if re.search(r"\b(tomorrow|tmrw|tomorow)\b", t):
        return (today + timedelta(days=1)).isoformat()
    if re.search(r"\btoday\b", t):
        return today.isoformat()
    m = re.search(r"\b(next|this|coming)?\s*(monday|tuesday|wednesday|thursday|friday|saturday|sunday|"
                  r"mon|tues?|wed|thu(?:rs?)?|fri|sat|sun)\b", t)
    if m:
        word = m.group(2)
        wd = WEEKDAYS.index(word) if word in WEEKDAYS else _WD_ALIASES[word]
        ahead = (wd - today.weekday()) % 7
        if ahead == 0 and m.group(1) == "next":
            ahead = 7
        return (today + timedelta(days=ahead)).isoformat()
    mon = MONTH_RE
    m = re.search(rf"\b(\d{{1,2}})(?:st|nd|rd|th)?\s*(?:of\s+)?{mon}\b", t)
    day_month = (int(m.group(1)), MONTHS.index(m.group(2)[:3]) + 1) if m else None
    if not day_month:
        m = re.search(rf"\b{mon}\s+(\d{{1,2}})(?:st|nd|rd|th)?\b", t)
        day_month = (int(m.group(2)), MONTHS.index(m.group(1)[:3]) + 1) if m else None
    if not day_month:
        m = re.search(r"\b(\d{1,2})/(\d{1,2})(?:/(\d{2,4}))?\b", t)
        if m:
            day_month = (int(m.group(1)), int(m.group(2)))
            if m.group(3):
                y = int(m.group(3))
                y = y + 2000 if y < 100 else y
                try:
                    return date(y, day_month[1], day_month[0]).isoformat()
                except ValueError:
                    return None
    if day_month:
        try:
            d = date(today.year, day_month[1], day_month[0])
            if d < today:
                d = date(today.year + 1, day_month[1], day_month[0])
            return d.isoformat()
        except ValueError:
            return None
    return None


_ORDINALS = {"first": 1, "1st": 1, "second": 2, "2nd": 2, "third": 3, "3rd": 3, "fourth": 4, "4th": 4,
             "fifth": 5, "5th": 5, "sixth": 6, "6th": 6, "last": -1}


def parse_choice_index(text: str) -> Optional[int]:
    t = text.lower().strip()
    m = re.search(r"\b(?:option|slot|number|no\.?|#)\s*(\d)\b", t) or re.fullmatch(r"\s*(\d)\s*[.)]?\s*", t)
    if m:
        return int(m.group(1))
    m = re.search(r"\b(first|1st|second|2nd|third|3rd|fourth|4th|fifth|5th|sixth|6th|last)\b(?:\s+(?:one|option|slot))?", t)
    if m and re.search(r"\b(one|option|slot|please|the)\b", t):
        return _ORDINALS[m.group(1)]
    return None


def parse_consultation_type(text: str) -> Optional[str]:
    t = text.lower()
    if re.search(r"\bvideo|online|tele", t):
        return "video"
    if re.search(r"on-?site|at (the|my) venue|visit (the|my)", t):
        return "on-site visit"
    if re.search(r"in-?person|in clinic|walk-?in", t):
        return "in-person"
    if re.search(r"in-?studio|at (the|your) studio", t):
        return "in-studio"
    return None


def is_retry_request(text: str) -> bool:
    return bool(re.search(r"\b(try again|retry|again please|one more time)\b", text.lower()))


def is_question(text: str) -> bool:
    t = text.strip().lower()
    return t.endswith("?") or bool(re.match(r"^(what|where|when|how|do you|does|is there|are you|can you tell|who)\b", t))


FAQ_KEYS = {
    "insurance": r"insurance|insured|cashless",
    "parking": r"parking|park my",
    "address": r"address|where are you|located|location|directions",
    "fees": r"\bfees?\b|cost|charges?|how much|price",
    "price": r"\bfees?\b|cost|charges?|how much|price",
    "emergency": r"emergency|urgent|ambulance",
    "delivery": r"deliver",
    "flowers": r"which flowers|what flowers|types of flowers|roses|orchids|lilies",
}


def faq_answer(text: str, faq: dict) -> Optional[str]:
    t = text.lower()
    for key, pattern in FAQ_KEYS.items():
        if key in faq and re.search(pattern, t):
            return faq[key]
    return None
