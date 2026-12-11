"""Date / time / timezone helpers. All appointment times are in the business's local timezone."""
from __future__ import annotations

import re
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo


def now_local(tz: str) -> datetime:
    return datetime.now(ZoneInfo(tz))


def today_local(tz: str) -> date:
    return now_local(tz).date()


def hhmm_to_minutes(value: str) -> int:
    h, m = value.split(":")
    return int(h) * 60 + int(m)


def minutes_to_hhmm(value: int) -> str:
    return f"{value // 60:02d}:{value % 60:02d}"


def pretty_time(hhmm: str) -> str:
    h, m = map(int, hhmm.split(":"))
    suffix = "AM" if h < 12 else "PM"
    return f"{(h % 12) or 12}:{m:02d} {suffix}"


def pretty_date(d: str | date) -> str:
    if isinstance(d, str):
        d = date.fromisoformat(d)
    return d.strftime("%A, %d %B %Y")


_TIME_RE = re.compile(r"^\s*(\d{1,2})(?::(\d{2}))?\s*([ap]\.?m\.?)?\s*$", re.I)


def normalize_time(value: str) -> str:
    """'3pm' / '15:00' / '3:30 PM' -> 'HH:MM'. Raises ValueError."""
    m = _TIME_RE.match(value or "")
    if not m:
        raise ValueError(f"Invalid time '{value}'. Use HH:MM (24h) or e.g. 3:30 PM.")
    h, mins, ampm = int(m.group(1)), int(m.group(2) or 0), (m.group(3) or "").lower().replace(".", "")
    if ampm == "pm" and h < 12:
        h += 12
    if ampm == "am" and h == 12:
        h = 0
    if not (0 <= h < 24 and 0 <= mins < 60):
        raise ValueError(f"Invalid time '{value}'.")
    return f"{h:02d}:{mins:02d}"


def normalize_date(value: str, tz: str) -> str:
    """Accept ISO 'YYYY-MM-DD' (preferred) plus 'today'/'tomorrow'. Raises ValueError."""
    v = (value or "").strip().lower()
    today = today_local(tz)
    if v == "today":
        return today.isoformat()
    if v == "tomorrow":
        return (today + timedelta(days=1)).isoformat()
    try:
        return date.fromisoformat(v).isoformat()
    except ValueError as exc:
        raise ValueError(f"Invalid date '{value}'. Use YYYY-MM-DD.") from exc
