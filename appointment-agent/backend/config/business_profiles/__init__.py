"""Business-specific configuration, kept separate from shared agent logic."""
from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path

PROFILE_DIR = Path(__file__).resolve().parent
SUPPORTED_BUSINESSES = ("clinic", "florist")


@lru_cache
def load_profile(business_type: str) -> dict:
    business_type = (business_type or "").lower().strip()
    if business_type not in SUPPORTED_BUSINESSES:
        raise ValueError(f"Unsupported business type '{business_type}'. Use one of {SUPPORTED_BUSINESSES}.")
    return json.loads((PROFILE_DIR / f"{business_type}.json").read_text(encoding="utf-8"))
