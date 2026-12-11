"""End-to-end demonstration scenarios (run with `pytest -s` to see the transcripts).

These drive the real API -> LangGraph -> tools -> SQLite stack. With no API key the
mock LLM is used; with LLM_PROVIDER=anthropic the same scenarios exercise Claude
(less deterministic wording, so assertions focus on persisted state).
"""
import re
from datetime import date, timedelta

from database.connection import get_connection
from services.time_utils import today_local


def db_booking(booking_id):
    with get_connection() as conn:
        row = conn.execute("SELECT * FROM appointments WHERE id=?", (booking_id,)).fetchone()
    return dict(row) if row else None


def ref_from(text):
    m = re.search(r"BK-[A-Z0-9]{6}", text)
    return m.group(0) if m else None


def next_weekday(d, wd):
    return d + timedelta(days=(wd - d.weekday()) % 7 or 7)


# ---------------------------------------------------------------- scenario 1
def test_scenario1_cardiologist_tomorrow_afternoon(convo):
    c = convo()
    r = c.say("I want to book a cardiologist tomorrow afternoon")
    assert "get_availability" in c.tools and "get_doctors" in c.tools
    assert "1." in r["reply"]  # options (afternoon slots, or alternatives if none)
    c.say("Option 1 please")
    r = c.say("My name is Priya Sharma, mobile 9876543210")
    assert "get_customer_details" in c.tools and "request_user_confirmation" in c.tools
    assert r["pending_action"]["action"] == "book"
    assert "book_appointment" not in c.tools  # never books without confirmation
    r = c.say("Yes, confirm")
    ref = ref_from(r["reply"])
    assert ref and "book_appointment" in c.tools
    row = db_booking(ref)
    assert row and row["status"] == "confirmed" and row["service_id"] == "svc-cardiology"


# ---------------------------------------------------------------- scenario 2
def test_scenario2_wedding_florist_saturday_morning(convo):
    c = convo()
    r = c.say("I need a florist for my wedding — book a consultation on Saturday morning")
    assert "get_florist_services" in c.tools and "get_availability" in c.tools
    sat = next_weekday(today_local("Asia/Kolkata") - timedelta(days=1), 5)
    assert sat.strftime("%d %B") in r["reply"]
    c.say("2")
    r = c.say("I'm new here. Kiran Das, 90000 11111")
    assert "register_customer" in c.tools and r["pending_action"]
    r = c.say("yes please")
    ref = ref_from(r["reply"])
    row = db_booking(ref)
    assert row["service_id"] == "svc-wedding" and row["appointment_date"] == sat.isoformat()
    assert int(row["appointment_time"][:2]) < 12


# ---------------------------------------------------------------- scenario 3
def test_scenario3_unavailable_slot_alternatives(convo):
    demo = db_booking("BK-DEMO01")  # Dr. Kapoor is already booked at this time
    c = convo()
    d = date.fromisoformat(demo["appointment_date"])
    r = c.say(f"Book a dermatologist on {d.isoformat()} at 11am")
    assert "isn't available" in r["reply"] and "1." in r["reply"]
    r = c.say("ok the first one. I'm Rahul Verma 9123456780")
    assert r["pending_action"] and r["pending_action"]["summary"]["time"] != "11:00"
    r = c.say("yes")
    assert db_booking(ref_from(r["reply"]))["status"] == "confirmed"


# ---------------------------------------------------------------- scenario 4
def test_scenario4_reschedule(convo):
    c = convo()
    c.say("Book a general physician on next Monday at 10am. My name is Asha Roy, phone 9811122233")
    r = c.say("yes")
    ref = ref_from(r["reply"])
    assert ref
    c2 = convo()
    r = c2.say(f"I need to reschedule my appointment {ref}")
    assert "get_booking_details" in c2.tools and "new date" in r["reply"].lower()
    r = c2.say("Move it to next Tuesday at 2:30 pm")
    assert r["pending_action"]["action"] == "reschedule"
    r = c2.say("yes go ahead")
    assert "modify_appointment" in c2.tools
    row = db_booking(ref)
    assert row["appointment_time"] == "14:30"
    assert date.fromisoformat(row["appointment_date"]).weekday() == 1


# ---------------------------------------------------------------- scenario 5
def test_scenario5_cancel(convo):
    c = convo()
    r = c.say("Cancel my booking BK-DEMO02")
    assert r["pending_action"]["action"] == "cancel" and "cancel_appointment" not in c.tools
    r = c.say("yes, cancel it")
    assert "cancel_appointment" in c.tools
    assert db_booking("BK-DEMO02")["status"] == "cancelled"


# ---------------------------------------------------------------- scenario 6
def test_scenario6_identify_existing_booking(convo):
    c = convo()
    r = c.say("Can you check my existing booking? My number is 9123456780")
    assert "get_customer_details" in c.tools and "BK-DEMO01" in r["reply"]
    r = c.say("What's the status of BK-DEMO01?")
    assert "get_booking_details" in c.tools and "confirmed" in r["reply"].lower()


# ------------------------------------------------------ agentic behaviours
def test_change_date_midway_and_incomplete_info(convo):
    c = convo()
    r = c.say("I'd like to see a dentist")
    assert "date" in r["reply"].lower()  # asks for the missing info
    c.say("tomorrow")
    r = c.say("Actually, make it the day after tomorrow in the morning")
    target = (today_local("Asia/Kolkata") + timedelta(days=2))
    assert "get_availability" in c.tools
    assert any(t["args"].get("date") == target.isoformat() for t in c.last["tool_trace"])


def test_unrelated_question_then_resume(convo):
    c = convo()
    c.say("Book a cardiologist")
    r = c.say("Do you accept insurance?")
    assert "insurance" in r["reply"].lower() and "date" in r["reply"].lower()


def test_api_failure_retry_and_recovery(convo):
    c = convo()
    r = c.say("Book a dermatologist next Wednesday", fail=3)  # 3 failures > 2 automatic retries
    assert "try again" in r["reply"].lower()
    assert any(not t["ok"] for t in c.last["tool_trace"])
    r = c.say("please try again")
    assert "get_availability" in c.tools and "1." in r["reply"]


def test_transient_failure_is_retried_transparently(convo):
    c = convo()
    r = c.say("Book a dermatologist next Wednesday", fail=1)
    assert "1." in r["reply"]
    assert "retr" in [t for t in c.last["tool_trace"] if t["name"] == "get_availability"][0]["summary"]


def test_switch_clinic_to_florist(convo):
    c = convo()
    c.say("I want a doctor's appointment, my name is Meena Pal and number 9700012345")
    r = c.say("Actually I'd rather book a custom bouquet consultation on Sunday")
    assert r["business_type"] == "florist"
    assert "get_business_context" in c.tools and "get_availability" in c.tools
    c.say("1")
    r = c.say("yes")  # customer details were remembered across the switch
    assert r["pending_action"] is None or ref_from(r["reply"])


def test_confirmation_guard_blocks_unconfirmed_writes():
    from workflows.policies import check_commit_allowed

    pending = {"action": "book", "turn": 3, "args": {"booking_details": {"business_type": "clinic", "service_id": "svc-dental",
               "provider_id": "doc-nair", "date": "2030-01-07", "time": "10:00", "customer_id": 1}}}
    args = {"booking_details": dict(pending["args"]["booking_details"])}
    assert check_commit_allowed("book", args, None, 4, "yes")  # no summary shown
    assert check_commit_allowed("book", args, pending, 3, "yes")  # same turn
    assert check_commit_allowed("book", args, pending, 4, "hmm, maybe")  # not explicit
    assert check_commit_allowed("book", {**args, "booking_details": {**args["booking_details"], "time": "11:00"}},
                                pending, 4, "yes")  # changed details
    assert check_commit_allowed("book", args, pending, 4, "Yes, please book it") is None


def test_db_prevents_double_booking():
    import sqlite3

    import pytest

    demo = db_booking("BK-DEMO01")
    with pytest.raises(sqlite3.IntegrityError, match="SLOT_CONFLICT"):
        with get_connection(write=True) as conn:  # overlapping interval, different start time
            conn.execute(
                """INSERT INTO appointments(id,business_id,service_id,customer_id,provider_id,appointment_date,
                   appointment_time,start_minute,end_minute,timezone,status) VALUES
                   ('BK-TEST99','clinic','svc-dermatology',1,'doc-kapoor',?,'11:15',675,705,'Asia/Kolkata','confirmed')""",
                (demo["appointment_date"],))


def test_single_chat_infers_business(convo):
    c = convo()
    r = c.say("I want to book an appointment")
    assert "clinic" in r["reply"].lower() and "florist" in r["reply"].lower()  # asks which business
    r = c.say("For the florist please, a custom bouquet")
    assert r["business_type"] == "florist" and "get_business_context" in c.tools
