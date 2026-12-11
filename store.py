"""Tiny JSON-file store so bookings survive between runs.

Swap this for a real database later; the domains only use load()/save().
"""

import json
from pathlib import Path

DATA_DIR = Path(__file__).parent / "data"


class JsonStore:
    def __init__(self, filename: str):
        self.path = DATA_DIR / filename

    def load(self) -> list[dict]:
        if not self.path.exists():
            return []
        return json.loads(self.path.read_text(encoding="utf-8"))

    def save(self, records: list[dict]) -> None:
        DATA_DIR.mkdir(exist_ok=True)
        self.path.write_text(json.dumps(records, indent=2), encoding="utf-8")

    def next_id(self, prefix: str) -> str:
        return f"{prefix}{len(self.load()) + 1001}"
