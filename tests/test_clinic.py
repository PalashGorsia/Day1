"""Clinic business rules (TC-CL-xx). Clock frozen at Fri 2026-12-11 08:00."""

import json

import pytest

from domains import clinic

SAT = "2026-12-12"
SUN = "2026-12-13"
MON = "2026-12-14"
TODAY = "2026-12-11"


@pytest.fixture(autouse=True)
def _frozen(clock):
    return clock


def book(doctor="D1", day=MON, time="10:00", name="Ravi", phone="9000000001", reason="fever"):
    return clinic.book_appointment(doctor, day, time, name, phone, reason)["appointment"]


# ---------- doctors ----------

def test_tc_cl_01_list_doctors_returns_all_four_with_fees():
    doctors = clinic.list_doctors()["doctors"]
    assert [d["doctor_id"] for d in doctors] == ["D1", "D2", "D3", "D4"]
    assert all({"name", "specialty", "fee_inr"} <= d.keys() for d in doctors)


def test_tc_cl_02_unknown_doctor_is_rejected():
    with pytest.raises(ValueError, match="Unknown doctor_id"):
        clinic.get_available_slots("D9", MON)


# ---------- slots ----------

def test_tc_cl_03_full_day_has_14_slots_without_lunch():
    slots = clinic.get_available_slots("D1", MON)["free_slots"]
    assert len(slots) == 14
    assert slots[0] == "09:00" and slots[-1] == "16:30"
    assert "13:00" not in slots and "13:30" not in slots


def test_tc_cl_04_saturday_is_open():
    assert len(clinic.get_available_slots("D1", SAT)["free_slots"]) == 14


def test_tc_cl_05_sunday_is_closed():
    with pytest.raises(ValueError, match="closed on Sundays"):
        clinic.get_available_slots("D1", SUN)


@pytest.mark.parametrize("bad, message", [
    ("2026-12-10", "in the past"),
    ("2027-01-11", "30 days ahead"),   # today + 31
    ("14-12-2026", "valid date"),
    ("tomorrow", "valid date"),
])
def test_tc_cl_06_invalid_dates_are_rejected(bad, message):
    with pytest.raises(ValueError, match=message):
        clinic.get_available_slots("D1", bad)


def test_tc_cl_07_last_bookable_day_is_today_plus_30():
    assert clinic.get_available_slots("D1", "2027-01-09")["free_slots"]  # +29, Saturday
    with pytest.raises(ValueError):
        clinic.get_available_slots("D1", "2027-01-11")  # +31


def test_tc_cl_08_today_hides_slots_that_already_started(clock):
    clock.set(2026, 12, 11, 10, 15)
    slots = clinic.get_available_slots("D1", TODAY)["free_slots"]
    assert slots[0] == "10:30"
    assert "10:00" not in slots


def test_tc_cl_09_today_after_closing_has_no_slots(clock):
    clock.set(2026, 12, 11, 17, 5)
    assert clinic.get_available_slots("D1", TODAY)["free_slots"] == []


# ---------- booking ----------

def test_tc_cl_10_booking_succeeds_and_is_saved(isolated_data):
    appt = book()
    assert appt["appointment_id"] == "APT1001"
    assert appt["status"] == "booked"
    assert appt["doctor"] == "Dr. Asha Rao" and appt["fee_inr"] == 500
    saved = json.loads((isolated_data / "clinic_appointments.json").read_text())
    assert saved == [appt]


def test_tc_cl_11_booked_slot_disappears_from_free_slots():
    book(time="10:00")
    assert "10:00" not in clinic.get_available_slots("D1", MON)["free_slots"]


def test_tc_cl_12_double_booking_same_doctor_is_rejected():
    book(time="10:00")
    with pytest.raises(ValueError, match="not free"):
        book(time="10:00", name="Someone else", phone="9000000002")


def test_tc_cl_13_same_time_with_another_doctor_is_allowed():
    book(doctor="D1", time="10:00")
    assert book(doctor="D2", time="10:00")["doctor_id"] == "D2"


@pytest.mark.parametrize("time", ["13:00", "10:15", "17:00", "9:00", "08:30"])
def test_tc_cl_14_off_grid_or_closed_times_are_rejected(time):
    with pytest.raises(ValueError, match="not free"):
        book(time=time)


def test_tc_cl_15_booking_on_sunday_is_rejected():
    with pytest.raises(ValueError, match="Sundays"):
        book(day=SUN)


# ---------- find / cancel ----------

def test_tc_cl_16_find_returns_only_that_phones_active_appointments():
    a = book(time="09:00", phone="111")
    book(time="09:30", phone="222")
    b = book(time="10:00", phone="111")
    clinic.cancel_appointment(b["appointment_id"])
    found = clinic.find_appointments("111")["appointments"]
    assert [x["appointment_id"] for x in found] == [a["appointment_id"]]
    assert clinic.find_appointments("999")["appointments"] == []


def test_tc_cl_17_cancel_frees_the_slot():
    appt = book(time="10:00")
    assert clinic.cancel_appointment(appt["appointment_id"]) == {"cancelled": True, "appointment_id": "APT1001"}
    assert "10:00" in clinic.get_available_slots("D1", MON)["free_slots"]


def test_tc_cl_18_cancel_twice_or_unknown_id_is_rejected():
    appt = book()
    clinic.cancel_appointment(appt["appointment_id"])
    with pytest.raises(ValueError, match="No active appointment"):
        clinic.cancel_appointment(appt["appointment_id"])
    with pytest.raises(ValueError, match="No active appointment"):
        clinic.cancel_appointment("APT9999")


def test_tc_cl_19_ids_stay_unique_after_a_cancellation():
    first = book(time="09:00")
    clinic.cancel_appointment(first["appointment_id"])
    second = book(time="09:00")
    assert second["appointment_id"] == "APT1002"


def test_tc_cl_20_bookings_survive_a_restart(isolated_data):
    book()
    reloaded = clinic.JsonStore("unused.json")
    reloaded.path = isolated_data / "clinic_appointments.json"
    assert reloaded.load()[0]["appointment_id"] == "APT1001"
