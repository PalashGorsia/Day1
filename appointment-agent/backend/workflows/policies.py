"""Deterministic safety policies enforced by the graph, independent of the LLM.

The LLM *cannot* book, reschedule or cancel unless:
  1. `request_user_confirmation` succeeded for the same action in an EARLIER user turn
     (so the summary was actually shown to the user), and
  2. the user's latest message is an explicit affirmation, and
  3. the commit arguments match what was confirmed.
"""
from __future__ import annotations

import re
from typing import Any, Optional

_AFFIRM = re.compile(
    r"\b(yes|yeah|yep|yup|sure|ok|okay|confirm(ed)?|correct|go ahead|proceed|book it|please do|do it|"
    r"sounds good|that'?s right|perfect|absolutely|definitely|haan|ha)\b", re.I)
_NEGATE = re.compile(
    r"\b(no|nope|don'?t|do not|wait|hold on|instead|actually|but|"
    r"change (it|that|the (time|date|slot|day|doctor|florist)))\b", re.I)


def is_affirmative(text: str) -> bool:
    text = (text or "").strip()
    if not text or not _AFFIRM.search(text):
        return False
    # "yes, but change the time" -> not a clean confirmation
    return not _NEGATE.search(text)


def is_negative(text: str) -> bool:
    t = (text or "").strip().lower()
    return bool(re.match(r"^(no|nope|nah|not now|don'?t|cancel that|wait)\b", t))


def _norm(value: Any) -> Any:
    if hasattr(value, "model_dump"):
        value = value.model_dump()
    if isinstance(value, dict):
        return {k: _norm(v) for k, v in value.items() if v not in (None, "")}
    if isinstance(value, str):
        return value.strip().upper() if re.fullmatch(r"bk-\w+", value.strip(), re.I) else value.strip()
    return value


def _key_fields(action: str, args: dict) -> dict:
    args = _norm(args)
    if action == "book":
        d = args.get("booking_details", {})
        return {k: str(d.get(k)) for k in ("business_type", "service_id", "provider_id", "date", "time", "customer_id")}
    if action == "reschedule":
        nd = args.get("new_details", {})
        return {"booking_id": args.get("booking_id"), "date": nd.get("date"), "time": nd.get("time"),
                "provider_id": nd.get("provider_id")}
    return {"booking_id": args.get("booking_id")}


def check_commit_allowed(action: str, commit_args: dict, pending: Optional[dict], turn: int,
                         last_user_text: str) -> Optional[str]:
    """Return None if allowed, otherwise a reason string (fed back to the LLM as a tool error)."""
    if not pending or pending.get("action") != action:
        return (f"CONFIRMATION_REQUIRED: call request_user_confirmation(action='{action}', ...) first, show the summary "
                "to the user and wait for their explicit confirmation.")
    if pending.get("turn", turn) >= turn:
        return "CONFIRMATION_REQUIRED: the summary was prepared in this same turn; present it and wait for the user's reply."
    if not is_affirmative(last_user_text):
        return "CONFIRMATION_REQUIRED: the user's latest message is not an explicit confirmation. Ask them to confirm."
    confirmed = _key_fields(action, pending.get("args", {}))
    requested = _key_fields(action, commit_args)
    # provider_id on reschedule is optional: treat None as "unchanged"
    mismatched = [k for k, v in confirmed.items() if v not in (None, "None") and str(requested.get(k)) != str(v)]
    if mismatched:
        return (f"CONFIRMATION_MISMATCH: fields {mismatched} differ from what the user confirmed "
                f"({confirmed}). Re-run request_user_confirmation with the new details.")
    return None
