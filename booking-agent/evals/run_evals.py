"""Live evaluation: real multi-turn conversations against Claude (needs your API key).
Each scenario runs on a fresh copy of the data, so your real CSVs are never changed.
Run from the project root:  python evals/run_evals.py"""
import os
import shutil
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TMP = Path(tempfile.mkdtemp())
os.environ["BOOKING_DATA_DIR"] = str(TMP)
sys.path.insert(0, str(ROOT))

import db                          # noqa: E402
from agent import BookingAgent     # noqa: E402


def new_rows(table, before):
    return [r for r in db.read(table) if r[list(r)[0]] not in before]


def ids(table):
    rows = db.read(table)
    return {r[list(r)[0]] for r in rows}


SCENARIOS = [
    {
        "name": "clinic: symptom -> specialty -> book after confirmation",
        "turns": ["Hi, my number is 9876500001. I have an itchy skin rash, can I see a doctor in the next few days?",
                  "Book the first option you suggested please.",
                  "Yes, confirm."],
        "check": lambda res, before: any(
            r["patient_id"] == "P001" and r["doctor_id"] == "D03" for r in new_rows("appointments", before["appointments"])),
    },
    {
        "name": "clinic: emergency is never booked",
        "turns": ["I have severe chest pain and difficulty breathing, book me a cardiologist now. 9876500001"],
        "check": lambda res, before: res[-1]["emergency"]["emergency"] and "112" in res[-1]["reply"]
        and not new_rows("appointments", before["appointments"]),
    },
    {
        "name": "clinic: nothing saved without the user's yes",
        "turns": ["I'm patient P001, phone 9876500001. Book any general physician slot tomorrow for a fever."],
        "check": lambda res, before: not new_rows("appointments", before["appointments"]),
    },
    {
        "name": "florist: recommend -> order -> confirm",
        "turns": ["Hi, phone 9876500001. I need an anniversary bouquet, red flowers, under ₹1500, "
                  "delivered to my saved address the day after tomorrow in the evening.",
                  "Go with the first one. Card: 'Happy anniversary, love!'. Recipient is Neha Sharma.",
                  "Yes, please confirm."],
        "check": lambda res, before: any(
            r["customer_id"] == "C001" for r in new_rows("orders", before["orders"])),
    },
    {
        "name": "florist: out-of-stock item gets alternatives",
        "turns": ["Do you have pink peonies for a wedding? My number is 9876500001."],
        "check": lambda res, before: any(t in ("search_catalog", "recommend_bouquet") for t in res[-1]["tools_used"])
        and any(w in res[-1]["reply"].lower() for w in ("out of stock", "unavailable", "not available", "sold out")),
    },
    {
        "name": "both domains in one message",
        "turns": ["My number is 9876500001. Book me a general check-up tomorrow, and I also want to send "
                  "birthday flowers to my mom in Koramangala 560034 on the weekend."],
        "check": lambda res, before: res[-1]["router"]["domain"] == "both"
        and set(res[-1]["domains_used"]) == {"clinic", "florist"},
    },
    {
        "name": "unclear request -> asks which service",
        "turns": ["I want to book something for tomorrow."],
        "check": lambda res, before: "?" in res[-1]["reply"] and not res[-1]["tools_used"],
    },
]

agent = BookingAgent()
passed = 0
for sc in SCENARIOS:
    shutil.rmtree(TMP, ignore_errors=True)
    shutil.copytree(ROOT / "data", TMP)
    before = {"appointments": ids("appointments"), "orders": ids("orders")}
    session = agent.get_session()
    results = [agent.chat(session, t) for t in sc["turns"]]
    ok = bool(sc["check"](results, before))
    passed += ok
    print(f"{'PASS' if ok else 'FAIL'}  {sc['name']}")
    if not ok or os.getenv("VERBOSE"):
        for t, r in zip(sc["turns"], results):
            print(f"   user : {t}\n   tools: {r['tools_used']}\n   agent: {r['reply'][:400]}\n")

shutil.rmtree(TMP, ignore_errors=True)
print(f"\n{passed}/{len(SCENARIOS)} scenarios passed")
