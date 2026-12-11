"""Settings shared by every module."""
import os
from datetime import datetime
from pathlib import Path

from dotenv import load_dotenv

BASE_DIR = Path(__file__).parent
load_dotenv(BASE_DIR / ".env")

DATA_DIR = Path(os.getenv("BOOKING_DATA_DIR", BASE_DIR / "data"))
MODEL = os.getenv("MODEL", "claude-sonnet-5-5")
MAX_STEPS = int(os.getenv("MAX_STEPS", "12"))

CLINIC_NAME = "CareWell Clinic"
SHOP_NAME = "Bloom Florist"
CITY = "Bengaluru"


def now() -> datetime:
    """Current time. Set BOOKING_NOW=2026-12-11T10:00 to freeze the clock for testing."""
    fixed = os.getenv("BOOKING_NOW")
    if fixed:
        return datetime.fromisoformat(fixed)
    return datetime.now().replace(second=0, microsecond=0)
