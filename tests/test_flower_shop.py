"""Flower shop business rules (TC-FS-xx). Clock frozen at Fri 2026-12-11 08:00."""

import pytest

from domains import flower_shop as fs

TODAY = "2026-12-11"
TOMORROW = "2026-12-12"


@pytest.fixture(autouse=True)
def _frozen(clock):
    return clock


def order(items=None, day=TOMORROW, slot="evening", phone="9000000001", card="Happy birthday!"):
    items = items if items is not None else [{"product_id": "P1", "quantity": 1}]
    return fs.place_order(items, "Arun", phone, "12 MG Road, Pune", day, slot, card)["order"]


def stock(pid):
    return next(p["in_stock"] for p in fs.list_products()["products"] if p["product_id"] == pid)


# ---------- catalogue ----------

def test_tc_fs_01_catalogue_lists_six_products_with_start_stock():
    data = fs.list_products()
    assert [p["product_id"] for p in data["products"]] == ["P1", "P2", "P3", "P4", "P5", "P6"]
    assert {p["product_id"]: p["in_stock"] for p in data["products"]} == {
        pid: p["stock"] for pid, p in fs.CATALOG.items()
    }
    assert data["delivery_fee_inr"] == 99 and data["free_delivery_above_inr"] == 1500


# ---------- delivery slots ----------

def test_tc_fs_02_future_day_has_all_three_slots():
    assert list(fs.get_delivery_slots(TOMORROW)["open_slots"]) == ["morning", "afternoon", "evening"]


@pytest.mark.parametrize("now, expected", [
    ((2026, 12, 11, 6, 59), ["morning", "afternoon", "evening"]),
    ((2026, 12, 11, 7, 0), ["morning", "afternoon", "evening"]),   # exactly 2h before 09:00
    ((2026, 12, 11, 7, 1), ["afternoon", "evening"]),
    ((2026, 12, 11, 14, 0), ["evening"]),
    ((2026, 12, 11, 14, 1), []),
    ((2026, 12, 11, 22, 30), []),  # now + 2h is after midnight
])
def test_tc_fs_03_same_day_needs_two_hours_notice(clock, now, expected):
    clock.set(*now)
    assert list(fs.get_delivery_slots(TODAY)["open_slots"]) == expected


@pytest.mark.parametrize("bad, message", [
    ("2026-12-10", "in the past"),
    ("2026-12-26", "14 days ahead"),  # today + 15
    ("12/12/2026", "valid date"),
])
def test_tc_fs_04_invalid_delivery_dates_are_rejected(bad, message):
    with pytest.raises(ValueError, match=message):
        fs.get_delivery_slots(bad)


def test_tc_fs_05_last_deliverable_day_is_today_plus_14():
    assert fs.get_delivery_slots("2026-12-25")["open_slots"]


# ---------- placing orders ----------

def test_tc_fs_06_order_below_threshold_pays_delivery_fee():
    o = order([{"product_id": "P1", "quantity": 1}])
    assert (o["subtotal_inr"], o["delivery_fee_inr"], o["total_inr"]) == (899, 99, 998)


def test_tc_fs_07_order_above_threshold_gets_free_delivery():
    o = order([{"product_id": "P1", "quantity": 2}])
    assert (o["subtotal_inr"], o["delivery_fee_inr"], o["total_inr"]) == (1798, 0, 1798)


def test_tc_fs_08_free_delivery_starts_exactly_at_threshold(monkeypatch):
    monkeypatch.setattr(fs, "FREE_DELIVERY_ABOVE_INR", 899)
    assert order([{"product_id": "P1", "quantity": 1}])["delivery_fee_inr"] == 0


def test_tc_fs_09_multi_item_order_totals_each_line():
    o = order([{"product_id": "P2", "quantity": 1}, {"product_id": "P6", "quantity": 2}])
    assert [l["line_total_inr"] for l in o["items"]] == [699, 1198]
    assert o["subtotal_inr"] == 1897 and o["delivery_fee_inr"] == 0


def test_tc_fs_10_order_saves_all_details():
    o = order(card="")
    assert o["order_id"] == "ORD1001" and o["status"] == "placed"
    assert o["delivery_slot"] == "evening (16:00-20:00)"
    assert o["card_message"] == ""
    assert o["payment"] == "cash or UPI on delivery"
    assert fs.find_orders("9000000001")["orders"] == [o]


def test_tc_fs_11_order_reserves_stock_and_cancel_returns_it():
    o = order([{"product_id": "P4", "quantity": 3}])
    assert stock("P4") == 1
    fs.cancel_order(o["order_id"])
    assert stock("P4") == 4


def test_tc_fs_12_more_than_stock_is_rejected():
    with pytest.raises(ValueError, match="Only 4"):
        order([{"product_id": "P4", "quantity": 5}])


def test_tc_fs_13_same_product_on_two_lines_cannot_exceed_stock():
    with pytest.raises(ValueError, match="Only 4"):
        order([{"product_id": "P4", "quantity": 3}, {"product_id": "P4", "quantity": 3}])
    assert stock("P4") == 4


def test_tc_fs_14_stock_is_shared_across_orders():
    order([{"product_id": "P4", "quantity": 3}], phone="111")
    with pytest.raises(ValueError, match="Only 1"):
        order([{"product_id": "P4", "quantity": 2}], phone="222")


@pytest.mark.parametrize("items, message", [
    ([], "no items"),
    ([{"product_id": "P1", "quantity": 0}], "at least 1"),
    ([{"product_id": "P1", "quantity": -2}], "at least 1"),
    ([{"product_id": "P99", "quantity": 1}], "Unknown product_id"),
])
def test_tc_fs_15_invalid_items_are_rejected(items, message):
    with pytest.raises(ValueError, match=message):
        order(items)


def test_tc_fs_16_failed_order_saves_nothing():
    with pytest.raises(ValueError):
        order([{"product_id": "P1", "quantity": 1}, {"product_id": "P99", "quantity": 1}])
    assert fs.find_orders("9000000001")["orders"] == []
    assert stock("P1") == 15


def test_tc_fs_17_closed_or_unknown_slot_is_rejected(clock):
    clock.set(2026, 12, 11, 15, 0)
    with pytest.raises(ValueError, match="not available"):
        order(day=TODAY, slot="morning")
    with pytest.raises(ValueError, match="not available"):
        order(slot="midnight")


# ---------- find / cancel ----------

def test_tc_fs_18_find_returns_only_active_orders_for_that_phone():
    keep = order(phone="111")
    gone = order(phone="111")
    order(phone="222")
    fs.cancel_order(gone["order_id"])
    assert [o["order_id"] for o in fs.find_orders("111")["orders"]] == [keep["order_id"]]


def test_tc_fs_19_cancel_twice_or_unknown_id_is_rejected():
    o = order()
    fs.cancel_order(o["order_id"])
    with pytest.raises(ValueError, match="No active order"):
        fs.cancel_order(o["order_id"])
    with pytest.raises(ValueError, match="No active order"):
        fs.cancel_order("ORD9999")
