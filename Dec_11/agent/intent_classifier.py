"""Runtime-aware intent & domain disambiguation (Clinic vs Florist vs Ambiguous)."""

import re
from dataclasses import dataclass
from typing import Optional

CLINIC_KEYWORDS = {
    "clinic", "clinical", "doctor", "dr", "dr.", "appointment", "appointments",
    "physician", "dentist", "dental", "dermatologist", "skin", "cardiologist",
    "heart", "patient", "checkup", "consultation", "medical", "health", "hospital",
    "calendly", "symptom", "fever", "toothache", "visit",
    # Specific seeded doctor names & common specialties
    "ananya", "sharma", "rajesh", "verma", "meera", "nair", "vikram", "patel",
    "neurologist", "pediatrician", "orthopedic",
}

FLORIST_KEYWORDS = {
    "florist", "flourish", "flourished", "flower", "flowers", "floral", "bouquet",
    "bouquets", "rose", "roses", "lily", "lilies", "tulip", "tulips", "sunflower",
    "sunflowers", "orchid", "orchids", "carnation", "carnations", "arrangement",
    "vase", "stem", "stems", "gift note", "deliver flowers", "flower order",
}

# Words like "order", "book", "booking", "schedule", "reserve" are domain-neutral!
GENERIC_BOOKING_VERBS = {
    "book", "booking", "order", "reserve", "schedule", "appointment", "place",
}

VIEW_BOOKINGS_PATTERNS = [
    r"\b(?:show|list|view|check|see|get|my)\b.*\b(?:appointments?|bookings?|orders?)\b",
    r"\bexisting\s+(?:appointments?|orders?|bookings?)\b",
]

BROWSE_CLINIC_PATTERNS = [
    r"\b(?:list|show|what|which|who|see)\b.*\b(?:doctors?|specialists?|slots?|availability|fees?)\b",
    r"\bhow much\b.*\b(?:doctor|dr\.?|fee|consultation|visit)\b",
]

BROWSE_FLORIST_PATTERNS = [
    r"\b(?:list|show|what|which|see|browse)\b.*\b(?:flowers?|bouquets?|catalog|stock|inventory|delivery)\b",
    r"\bhow much\b.*\b(?:rose|lily|lilies|tulip|sunflower|orchid|carnation|bouquet|flower)\b",
]

CANCEL_PATTERN = re.compile(
    r"\bcancel\b\s+(?:my\s+)?(?:appointment|booking|order)?\s*(?:code\s*)?([A-Z]{3}-[A-Z0-9-]+)?",
    re.IGNORECASE,
)


@dataclass
class IntentDecision:
    domain: Optional[str]  # "clinic" | "florist" | None (ambiguous)
    action: str  # "book" | "browse" | "view_bookings" | "cancel" | "disambiguate" | "env_mismatch"
    confidence: str  # "runtime_locked" | "explicit" | "ambiguous"
    reason: str
    detected_domain: Optional[str] = None
    cancel_code: Optional[str] = None


def _score_keywords(text_lower: str) -> tuple:
    tokens = set(re.findall(r"[a-z]+", text_lower))
    clinic_hits = [kw for kw in CLINIC_KEYWORDS if (" " in kw and kw in text_lower) or kw in tokens]
    florist_hits = [kw for kw in FLORIST_KEYWORDS if (" " in kw and kw in text_lower) or kw in tokens]
    return clinic_hits, florist_hits


def classify_intent(
    message: str,
    runtime_env: str = "auto",
    active_domain: Optional[str] = None,
) -> IntentDecision:
    """Identify user intent and domain context given runtime_env and conversation state."""
    text_lower = message.lower().strip()
    clinic_hits, florist_hits = _score_keywords(text_lower)

    detected_domain: Optional[str] = None
    if len(clinic_hits) > len(florist_hits) and clinic_hits:
        detected_domain = "clinic"
    elif len(florist_hits) > len(clinic_hits) and florist_hits:
        detected_domain = "florist"

    # Check explicit cancellation with confirmation/order code
    cancel_match = CANCEL_PATTERN.search(message)
    if cancel_match and cancel_match.group(1):
        code = cancel_match.group(1).upper()
        code_domain = "clinic" if code.startswith("CLN-") else ("florist" if code.startswith("FLR-") else detected_domain or active_domain)
        if runtime_env in ("clinic", "florist") and code_domain and code_domain != runtime_env:
            return IntentDecision(
                domain=runtime_env,
                action="env_mismatch",
                confidence="runtime_locked",
                detected_domain=code_domain,
                reason=f"Code {code} belongs to {code_domain}, while runtime environment is {runtime_env}.",
            )
        return IntentDecision(
            domain=code_domain,
            action="cancel",
            confidence="explicit",
            detected_domain=code_domain,
            cancel_code=code,
            reason=f"Cancellation requested for code {code}.",
        )

    # Check if runtime environment restricts domain (Gurdev's runtime context requirement)
    if runtime_env in ("clinic", "florist"):
        if detected_domain and detected_domain != runtime_env and not active_domain:
            return IntentDecision(
                domain=runtime_env,
                action="env_mismatch",
                confidence="runtime_locked",
                detected_domain=detected_domain,
                reason=(
                    f"Runtime environment is set to '{runtime_env}', but your request mentions '{detected_domain}'."
                ),
            )
        target_domain = runtime_env
        action = _detect_sub_action(text_lower, target_domain)
        return IntentDecision(
            domain=target_domain,
            action=action,
            confidence="runtime_locked",
            detected_domain=detected_domain or target_domain,
            reason=f"Resolved via runtime environment '{runtime_env}'.",
        )

    # Runtime is "auto" (multi-domain interactive mode)
    # 1. Explicit domain cues in this message override ambiguity
    if detected_domain:
        action = _detect_sub_action(text_lower, detected_domain)
        return IntentDecision(
            domain=detected_domain,
            action=action,
            confidence="explicit",
            detected_domain=detected_domain,
            reason=f"Detected {detected_domain} keywords: {clinic_hits if detected_domain == 'clinic' else florist_hits}.",
        )

    # 2. If user is already inside an active domain flow (e.g., answering a missing slot), stay in that domain
    if active_domain in ("clinic", "florist"):
        action = _detect_sub_action(text_lower, active_domain)
        return IntentDecision(
            domain=active_domain,
            action=action,
            confidence="explicit",
            detected_domain=active_domain,
            reason=f"Continuing active '{active_domain}' booking session.",
        )

    # 3. Check if user asks to view existing bookings/orders generically
    for pat in VIEW_BOOKINGS_PATTERNS:
        if re.search(pat, text_lower):
            return IntentDecision(
                domain=None,
                action="view_bookings",
                confidence="ambiguous",
                reason="Listing both clinic appointments and florist orders in auto mode.",
            )

    # 4. Generic booking/order query without clinic/florist context -> ask to disambiguate!
    tokens = set(re.findall(r"[a-z]+", text_lower))
    if tokens & GENERIC_BOOKING_VERBS:
        return IntentDecision(
            domain=None,
            action="disambiguate",
            confidence="ambiguous",
            reason=(
                "Generic booking/order intent without clinic or florist context in 'auto' runtime."
            ),
        )

    # 5. General conversation / non-booking prompt
    return IntentDecision(
        domain=None,
        action="general_chat",
        confidence="explicit",
        reason="General conversational input without booking/clinic/florist keywords.",
    )


def _detect_sub_action(text_lower: str, domain: str) -> str:
    # Check viewing existing bookings/orders first
    for pat in VIEW_BOOKINGS_PATTERNS:
        if re.search(pat, text_lower):
            # Ignore if user explicitly says "book an appointment" / "place an order"
            if not re.search(r"\b(?:book|place|create|make|need|want)\b", text_lower):
                return "view_bookings"

    patterns = BROWSE_CLINIC_PATTERNS if domain == "clinic" else BROWSE_FLORIST_PATTERNS
    for pat in patterns:
        if re.search(pat, text_lower):
            if not re.search(r"\b(?:book|place|order|reserve)\b", text_lower):
                return "browse"

    return "book"
