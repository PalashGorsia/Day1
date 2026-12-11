"""
Tests for the backend rules. No API key needed:  python test_backend.py
These prove the safety rules hold even if an agent misbehaves.
"""

import fake_backend as b

# Booking needs confirmation
assert b.create_appointment("P001", "D1", "2026-12-14 10:00", False)["error"] == "CONFIRMATION_REQUIRED"
# Valid booking
assert b.create_appointment("P001", "D1", "2026-12-14 10:00", True)["ok"]
# Same slot again -> gone
assert b.create_appointment("P002", "D1", "2026-12-14 10:00", True)["error"] == "SLOT_NO_LONGER_AVAILABLE"
# Unknown patient
assert b.create_appointment("HACKER", "D2", "2026-12-15 09:00", True)["error"] == "NOT_AUTHORIZED"
# Patients only see their own appointments
assert len(b.get_my_appointments("P001")["appointments"]) == 1
assert len(b.get_my_appointments("P002")["appointments"]) == 0

# Reschedule / cancel: only your own, only with confirmation
appt_id = b.get_my_appointments("P001")["appointments"][0]["id"]
assert b.cancel_appointment("P001", appt_id, False)["error"] == "CONFIRMATION_REQUIRED"
assert b.cancel_appointment("P002", appt_id, True)["error"] == "NOT_FOUND"
assert b.reschedule_appointment("P001", appt_id, "2026-12-14 14:30", True)["ok"]
assert "2026-12-14 10:00" in b.SLOTS["D1"]  # old slot freed
assert b.cancel_appointment("P001", appt_id, True)["ok"]
assert b.cancel_appointment("P001", appt_id, True)["error"] == "NOT_FOUND"  # already cancelled

# Prescription rules
assert b.create_order("P002", "M2", 1, True)["error"] == "PRESCRIPTION_REQUIRED"
assert b.create_order("P001", "M2", 1, True)["ok"]
# Out of stock / too many
assert b.create_order("P001", "M3", 1, True)["error"] == "ITEM_UNAVAILABLE"
assert b.create_order("P001", "M2", 100, True)["error"] == "ITEM_UNAVAILABLE"
# Invalid quantity
assert b.create_order("P001", "M1", 0, True)["error"] == "VALIDATION_ERROR"
# Totals come from the backend
assert b.calculate_order_total("M1", 2)["total"] == 63.0
# Another patient's order is hidden
order_id = b.create_order("P001", "M1", 1, True)["order"]["id"]
assert b.get_order_status("P002", order_id)["error"] == "NOT_FOUND"

print("All backend rule tests passed.")
