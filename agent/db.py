"""Tiny JSON-file data store."""
import copy
import json
import os
import random
import string
from pathlib import Path

DB_FILE = Path(os.environ.get("BOOKING_DB", Path(__file__).resolve().parent.parent / "data" / "db.json"))

SEED = {
    "doctors": [
        {"name": "Dr. Sharma", "specialty": "dentist"},
        {"name": "Dr. Mehta", "specialty": "general physician"},
        {"name": "Dr. Kapoor", "specialty": "dermatologist"},
    ],
    "flowers": [
        {"name": "rose", "price_per_stem": 30},
        {"name": "tulip", "price_per_stem": 45},
        {"name": "lily", "price_per_stem": 60},
        {"name": "sunflower", "price_per_stem": 25},
        {"name": "orchid", "price_per_stem": 120},
    ],
    "appointments": [],
    "orders": [],
}


def load() -> dict:
    if not DB_FILE.exists():
        save(copy.deepcopy(SEED))
    return json.loads(DB_FILE.read_text())


def save(db: dict) -> None:
    DB_FILE.parent.mkdir(parents=True, exist_ok=True)
    DB_FILE.write_text(json.dumps(db, indent=2))


def new_id(prefix: str) -> str:
    return f"{prefix}-" + "".join(random.choices(string.ascii_uppercase + string.digits, k=5))
