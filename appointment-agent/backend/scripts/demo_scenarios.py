"""Run the six demonstration scenarios against a RUNNING backend and verify the database.

    cd backend && ../.venv/bin/python scripts/demo_scenarios.py [--url http://127.0.0.1:8000]
"""
from __future__ import annotations

import argparse
import re
import sqlite3
import sys
from pathlib import Path

import httpx

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from config.settings import get_settings  # noqa: E402


class Chat:
    def __init__(self, base: str):
        self.http = httpx.Client(base_url=base, timeout=180)
        r = self.http.post("/api/sessions", json={"business_type": None}).json()
        self.sid = r["session"]["id"]

    def say(self, text: str, fail: int = 0) -> dict:
        r = self.http.post("/api/chat", json={"session_id": self.sid, "message": text, "business_type": None,
                                              "simulate_api_failures": fail})
        r.raise_for_status()
        data = r.json()
        tools = ", ".join(t["name"] + ("" if t["ok"] else " ✗") for t in data["tool_trace"]) or "—"
        print(f"\n  USER : {text}\n  tools: {tools}\n  AGENT: " + data["reply"].replace("\n", "\n         "))
        return data


def ref(text: str):
    m = re.search(r"BK-[A-Z0-9]{6}", text)
    return m.group(0) if m else None


def db_row(booking_id: str):
    conn = sqlite3.connect(get_settings().database_path)
    conn.row_factory = sqlite3.Row
    row = conn.execute("SELECT id, service_id, provider_id, appointment_date, appointment_time, status FROM appointments "
                       "WHERE id=?", (booking_id,)).fetchone()
    conn.close()
    return dict(row) if row else None


def header(title: str):
    print("\n" + "=" * 90 + f"\n{title}\n" + "=" * 90)


def main(base: str) -> None:
    results = {}

    header("Scenario 1: cardiologist tomorrow afternoon")
    c = Chat(base)
    c.say("I want to book a cardiologist tomorrow afternoon")
    c.say("Option 1 please")
    c.say("My name is Priya Sharma, mobile 9876543210")
    b1 = ref(c.say("Yes, confirm")["reply"])
    results["1 book cardiologist"] = db_row(b1)

    header("Scenario 2: wedding florist consultation on Saturday morning")
    c = Chat(base)
    c.say("I need a florist for my wedding — book a consultation on Saturday morning")
    c.say("2")
    c.say("I'm new here. Kiran Das, 90000 11111")
    results["2 book wedding florist"] = db_row(ref(c.say("yes please")["reply"]))

    header("Scenario 3: unavailable slot -> alternatives")
    demo = db_row("BK-DEMO01")
    c = Chat(base)
    c.say(f"Book a dermatologist on {demo['appointment_date']} at {demo['appointment_time']}")
    c.say("the first one. I'm Rahul Verma 9123456780")
    results["3 alternative slot"] = db_row(ref(c.say("yes")["reply"]))

    header("Scenario 4: reschedule an existing appointment")
    c = Chat(base)
    c.say(f"I need to reschedule my appointment {b1}")
    c.say("Move it to next Tuesday at 2:30 pm")
    c.say("yes go ahead")
    results["4 rescheduled"] = db_row(b1)

    header("Scenario 5: cancel an existing appointment")
    c = Chat(base)
    c.say("Please cancel my booking BK-DEMO02")
    c.say("yes, cancel it")
    results["5 cancelled"] = db_row("BK-DEMO02")

    header("Scenario 6: identify an existing booking")
    c = Chat(base)
    c.say("Can you find my existing booking? My number is 9123456780")
    c.say("What's the status of BK-DEMO01?")
    results["6 looked up"] = db_row("BK-DEMO01")

    header("Extra: API outage + retry, date change midway, unrelated question, clinic -> florist switch")
    c = Chat(base)
    c.say("Book a dermatologist next Wednesday", fail=3)
    c.say("please try again")
    c.say("Actually make it Thursday instead")
    c.say("Is there parking?")
    c.say("Hmm, actually I'd rather book a custom bouquet consultation on Sunday instead")

    header("Database verification (read directly from SQLite)")
    for k, v in results.items():
        print(f"  {k:<24} {v}")


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--url", default="http://127.0.0.1:8000")
    main(p.parse_args().url)
