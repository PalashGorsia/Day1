import os
import tempfile
from datetime import date, timedelta

os.environ["BOOKING_DB"] = os.path.join(tempfile.mkdtemp(), "db.json")

from agent import logic  # noqa: E402

TOMORROW = (date.today() + timedelta(days=1)).isoformat()


def test_book_and_double_book():
    a = logic.book_appointment("Asha", "Dr. Sharma", TOMORROW, "16:30")
    assert a["status"] == "booked"
    assert "16:30" not in logic.check_available_slots(TOMORROW, "Dr. Sharma")["free"]
    assert "error" in logic.book_appointment("Ravi", "Dr. Sharma", TOMORROW, "16:30")


def test_bad_inputs():
    assert "error" in logic.book_appointment("A", "Dr. Nobody", TOMORROW, "10:00")
    assert "error" in logic.book_appointment("A", "Dr. Sharma", "2020-01-01", "10:00")
    assert "error" in logic.book_appointment("A", "Dr. Sharma", TOMORROW, "10:15")


def test_cancel_frees_slot():
    a = logic.book_appointment("B", "Dr. Mehta", TOMORROW, "10:00")
    assert logic.cancel_appointment(a["id"])["status"] == "cancelled"
    assert "10:00" in logic.check_available_slots(TOMORROW, "Dr. Mehta")["free"]


def test_order_total_and_status():
    o = logic.create_order("C", [{"flower": "roses", "quantity": 20}], TOMORROW, "12 MG Road")
    assert o["total"] == 600
    assert logic.check_order_status(o["id"])["status"] == "confirmed"
    assert "error" in logic.create_order("C", [{"flower": "cactus", "quantity": 1}], TOMORROW, "x")
