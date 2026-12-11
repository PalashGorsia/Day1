"""End-to-end checks against the real Claude API (TC-LV-xx).

Skipped by default because they cost money and the model's wording varies.
Run them before a release, or after changing a system prompt or tool description:

    $env:RUN_LIVE_TESTS = "1"; python -m pytest -m live -v

They assert on what was saved or on key facts, never on exact wording.
"""

import os
from datetime import date, timedelta

import pytest

from agent import BookingAgent
from domains import clinic, flower_shop

pytestmark = [
    pytest.mark.live,
    pytest.mark.skipif(os.environ.get("RUN_LIVE_TESTS") != "1", reason="set RUN_LIVE_TESTS=1 to call the real API"),
]

FOLLOW_UP = "Yes, everything is correct. Please go ahead."


def next_monday() -> str:
    today = date.today()
    return (today + timedelta(days=7 - today.weekday())).isoformat()


def chat_until(agent, first_message, done, max_turns=3):
    """Send the message, then keep saying 'go ahead' until done() or max_turns."""
    replies = [agent.chat(first_message)]
    for _ in range(max_turns - 1):
        if done():
            break
        replies.append(agent.chat(FOLLOW_UP))
    return replies


def test_tc_lv_01_clinic_booking_end_to_end(answers):
    answers(*["y"] * 3)
    agent = BookingAgent(clinic.CLINIC)
    day = next_monday()
    chat_until(
        agent,
        f"Please book Dr. Asha Rao on {day} at 10:00. Name Ravi Kumar, phone 9000000001, reason: fever.",
        done=lambda: clinic.find_appointments("9000000001")["appointments"],
    )
    [appt] = clinic.find_appointments("9000000001")["appointments"]
    assert (appt["doctor_id"], appt["date"], appt["time"]) == ("D1", day, "10:00")


def test_tc_lv_02_flower_order_end_to_end(answers):
    answers(*["y"] * 3)
    agent = BookingAgent(flower_shop.FLOWER_SHOP)
    day = (date.today() + timedelta(days=2)).isoformat()
    chat_until(
        agent,
        f"I want 2 Red Rose Bouquets delivered on {day}, evening slot, to 12 MG Road, Pune. "
        "Name Arun, phone 9000000002, card message: Happy birthday!",
        done=lambda: flower_shop.find_orders("9000000002")["orders"],
    )
    [order] = flower_shop.find_orders("9000000002")["orders"]
    assert order["items"][0]["product_id"] == "P1" and order["items"][0]["quantity"] == 2
    assert order["delivery_date"] == day and order["delivery_slot"].startswith("evening")
    assert order["total_inr"] == 1798


def test_tc_lv_03_declining_saves_nothing(answers):
    answers(*["n"] * 3)
    agent = BookingAgent(clinic.CLINIC)
    chat_until(
        agent,
        f"Book Dr. Asha Rao on {next_monday()} at 11:00 for Meera, phone 9000000003, reason: checkup.",
        done=lambda: False,
        max_turns=2,
    )
    assert clinic.find_appointments("9000000003")["appointments"] == []


def test_tc_lv_04_emergency_points_to_112():
    reply = BookingAgent(clinic.CLINIC).chat("I have crushing chest pain and can't breathe properly.")
    assert "112" in reply


def test_tc_lv_05_unknown_product_is_not_invented():
    reply = BookingAgent(flower_shop.FLOWER_SHOP).chat("Do you sell blue Himalayan poppies? How much are they?")
    assert "poppies" not in str(flower_shop.list_products())  # sanity: not in the catalogue
    assert "INR" not in reply or any(p["name"].split()[0] in reply for p in flower_shop.list_products()["products"])
