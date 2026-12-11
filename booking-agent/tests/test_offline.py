"""Offline tests: intelligence layer, tools and the agent loop (with a fake LLM).
No API key needed.  Run from the project root:  python tests/test_offline.py"""
import os
import shutil
import sys
import tempfile
from pathlib import Path
from types import SimpleNamespace as NS

ROOT = Path(__file__).resolve().parent.parent
TMP = Path(tempfile.mkdtemp())
shutil.copytree(ROOT / "data", TMP, dirs_exist_ok=True)       # never touch the real data
os.environ["BOOKING_DATA_DIR"] = str(TMP)
sys.path.insert(0, str(ROOT))

import db                                   # noqa: E402
import intelligence as intel                # noqa: E402
import tools_clinic as clinic               # noqa: E402
import tools_florist as florist             # noqa: E402
import tools_shared as shared               # noqa: E402
from agent import BookingAgent, Session     # noqa: E402
from config import now                      # noqa: E402

passed = 0


def check(name, cond, info=""):
    global passed
    if not cond:
        raise AssertionError(f"FAIL {name} {info}")
    passed += 1
    print(f"ok   {name}")


# ---------------------------------------------------------------- intelligence layer
check("route clinic", intel.route("I need a doctor for my knee")["domain"] == "clinic")
check("route florist", intel.route("send a bouquet of roses")["domain"] == "florist")
check("route both", intel.route("book a check-up and send flowers to mom")["domain"] == "both")
check("route unclear", intel.route("I want to book something for tomorrow")["domain"] == "unclear")
check("triage emergency", intel.triage("I have chest pain and feel dizzy")["emergency"])
check("triage negation", not intel.triage("no chest pain, just a cough")["emergency"])
check("triage normal", not intel.triage("I have a mild fever")["emergency"])

p = intel.parse_when("tomorrow 5pm")
check("parse tomorrow 5pm", p["time"] == "17:00" and p["time_of_day"] == "evening"
      and p["date"] == str(now().date() + __import__("datetime").timedelta(days=1)), p)
check("parse weekday", intel.parse_when("next friday morning")["weekday"] == "Friday")
check("parse '14 feb'", intel.parse_when("14 feb")["date"].endswith("-02-14"))

check("specialty rash", intel.suggest_specialty("itchy skin rash")[0]["specialty"] == "Dermatology")
check("specialty child", intel.suggest_specialty("fever", age=6)[0]["specialty"] == "Pediatrics")
check("specialty fallback", intel.suggest_specialty("not feeling great")[0]["specialty"] == "General Physician")

rec = intel.recommend_bouquets("anniversary", 1500, ["red"])
check("recommend anniversary red", rec["recommendations"][0]["bouquet_id"] in ("B01", "B10"), rec["recommendations"][0])
rec = intel.recommend_bouquets("wedding", 3000, ["pink"])
check("peony bouquet flagged out of stock",
      any(r["bouquet_id"] == "B07" for r in rec["matching_but_out_of_stock"]))
check("substitutes for peony", len(intel.substitutes("F12")) > 0)

prof = intel.patient_profile("P001")
check("profile usual doctor", prof["usual_doctor"]["doctor_id"] == "D01" and prof["also_florist_customer"] == "C001")
check("customer profile", "Classic Red Romance" in intel.customer_profile("C001")["favourite_items"])

# ---------------------------------------------------------------- clinic tools + confirm flow
s = Session()
s.turn = 1
slots = clinic.find_available_slots(s, specialty="Dermatology", patient_id="P001", limit=3)
check("slots found", slots.get("best"), slots)
slot = slots["best"][0]
prop = clinic.book_appointment(s, "P001", slot["doctor_id"], slot["date"], slot["time"], "Skin rash")
check("booking returns proposal", prop["status"] == "needs_confirmation", prop)
same_turn = shared.confirm_action(s, prop["proposal_id"])
check("confirm blocked in same turn", same_turn["status"] == "error")
s.turn = 2
done = shared.confirm_action(s, prop["proposal_id"])
check("confirm next turn books", done["status"] == "booked", done)
check("appointment saved", db.get("appointments", "appointment_id", done["appointment_id"])["status"] == "booked")
again = clinic.book_appointment(s, "P002", slot["doctor_id"], slot["date"], slot["time"], "x")
check("double booking blocked", again["status"] == "invalid" and again["alternatives"], again)
bad = clinic.book_appointment(s, "P001", "D02", "2020-01-01", "10:00", "x")
check("past date blocked", bad["status"] == "invalid")

# ---------------------------------------------------------------- florist tools
day = (now().date() + __import__("datetime").timedelta(days=3)).isoformat()
dl = florist.check_delivery(s, [{"item_id": "B01", "qty": 1}], "delivery", day, "evening", "560001")
check("delivery ok", dl["ok"] and dl["quote"]["total"] == 899 + 49, dl)
check("unknown pincode", not florist.check_delivery(s, [{"item_id": "B01", "qty": 1}], "delivery", day, "evening", "110001")["ok"])
check("out of stock", not florist.check_delivery(s, [{"item_id": "B07", "qty": 1}], "pickup", day, "evening")["ok"])
stock_before = int(db.get("flowers", "flower_id", "F01")["stock"])
prop = florist.create_order(s, "C001", [{"item_id": "B01", "qty": 1}], "delivery", day, "evening",
                            card_message="Happy anniversary!", occasion="anniversary")
check("order proposal", prop["status"] == "needs_confirmation", prop)
s.turn = 3
o = shared.confirm_action(s, prop["proposal_id"])
check("order confirmed", o["status"] == "confirmed", o)
check("stock reserved", int(db.get("flowers", "flower_id", "F01")["stock"]) == stock_before - 12)
c = florist.cancel_order(s, o["order_id"])
s.turn = 4
shared.confirm_action(s, c["proposal_id"])
check("cancel restores stock", int(db.get("flowers", "flower_id", "F01")["stock"]) == stock_before)

# ---------------------------------------------------------------- agent loop with a fake LLM
script = [
    [NS(type="tool_use", id="t1", name="find_person", input={"domain": "florist", "phone": "9876500001"})],
    [NS(type="tool_use", id="t2", name="recommend_bouquet", input={"occasion": "anniversary", "budget": 1500, "customer_id": "C001"})],
    [NS(type="text", text="Here are some options...")],
]


class FakeMessages:
    def __init__(self):
        self.i = 0

    def create(self, **kw):
        out = NS(content=script[self.i])
        self.i += 1
        return out


agent = BookingAgent(client=NS(messages=FakeMessages()))
sess = agent.get_session()
r = agent.chat(sess, "Anniversary flowers please, my number is 9876500001")
check("agent loop runs tools", r["tools_used"] == ["find_person", "recommend_bouquet"], r["tools_used"])
check("agent domain", r["domains_used"] == ["florist"] and r["router"]["domain"] == "florist")
r = agent.chat(sess, "I suddenly have chest pain and can't breathe")
check("emergency short-circuits LLM", r["emergency"]["emergency"] and "112" in r["reply"] and not r["tools_used"])

shutil.rmtree(TMP)
print(f"\nAll {passed} checks passed.")
