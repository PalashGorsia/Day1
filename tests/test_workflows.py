import json
import shutil
from pathlib import Path

import httpx
from fastapi.testclient import TestClient

from app.main import create_app


def _make_client(tmp_path, http_transport=None) -> TestClient:
    db_file = str(tmp_path / "test_bookings.db")
    cfg_copy = tmp_path / "businesses.json"
    shutil.copy(Path(__file__).resolve().parent.parent / "businesses.json", cfg_copy)
    app = create_app(
        db_path=db_file,
        force_mock=True,
        businesses_config_path=str(cfg_copy),
        http_transport=http_transport,
    )
    return TestClient(app)


def test_health_endpoint(tmp_path):
    client = _make_client(tmp_path)
    res = client.get("/api/health")
    assert res.status_code == 200
    data = res.json()
    assert data["status"] == "ok"
    assert data["mode"] == "mock"


def test_clinic_booking_reschedule_and_cancel_via_chat(tmp_path):
    client = _make_client(tmp_path)

    # 1. Book an appointment via natural language
    res = client.post(
        "/api/chat",
        json={
            "session_id": "s-clinic",
            "message": "Book a clinic appointment for Alice Smith on 2026-12-20 at 10:00 AM with Dr. Sarah Jenkins",
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["domain"] == "clinic"
    assert "CLN-" in body["reply"]

    # Verify in Clinic dashboard API
    appts = client.get("/api/clinic/appointments").json()["appointments"]
    assert len(appts) == 1
    ref = appts[0]["booking_ref"]
    assert appts[0]["status"] == "confirmed"

    # 2. Reschedule via chat
    res2 = client.post(
        "/api/chat",
        json={
            "session_id": "s-clinic",
            "message": f"Reschedule {ref} to 2026-12-22 at 2:30 PM",
        },
    )
    assert res2.status_code == 200
    assert "rescheduled" in res2.json()["reply"].lower()

    # 3. Cancel via chat
    res3 = client.post(
        "/api/chat",
        json={"session_id": "s-clinic", "message": f"Cancel {ref}"},
    )
    assert res3.status_code == 200
    assert "cancelled" in res3.json()["reply"].lower()

    appts_after = client.get("/api/clinic/appointments").json()["appointments"]
    assert appts_after[0]["status"] == "cancelled"


def test_flourished_order_update_and_cancel_via_chat(tmp_path):
    client = _make_client(tmp_path)

    # 1. Browse catalog
    cat_res = client.post(
        "/api/chat",
        json={"session_id": "s-flower", "message": "Show Flourished flower catalog"},
    )
    assert cat_res.status_code == 200
    assert cat_res.json()["domain"] == "flourished"
    assert "Crimson Rose Bouquet" in cat_res.json()["reply"]

    # 2. Place flower order
    order_res = client.post(
        "/api/chat",
        json={
            "session_id": "s-flower",
            "message": "Order 2 Crimson Rose Bouquet for Bob Lee, deliver to 42 Oak Street on 2026-12-21",
        },
    )
    assert order_res.status_code == 200
    assert "FLR-" in order_res.json()["reply"]

    orders = client.get("/api/flowers/orders").json()["orders"]
    assert len(orders) == 1
    order_ref = orders[0]["order_ref"]
    assert orders[0]["quantity"] == 2
    assert orders[0]["total_price"] == 90.0

    # 3. Update delivery date
    upd_res = client.post(
        "/api/chat",
        json={"session_id": "s-flower", "message": f"Update {order_ref} to 2026-12-24"},
    )
    assert upd_res.status_code == 200
    assert "2026-12-24" in upd_res.json()["reply"]

    # 4. Cancel order
    can_res = client.post(
        "/api/chat",
        json={"session_id": "s-flower", "message": f"Cancel {order_ref}"},
    )
    assert can_res.status_code == 200
    assert "cancelled" in can_res.json()["reply"].lower()


def test_multiturn_slot_filling_for_clinic(tmp_path):
    client = _make_client(tmp_path)

    r1 = client.post(
        "/api/chat",
        json={"session_id": "s-multi", "message": "I want to book a clinic appointment"},
    )
    assert "name" in r1.json()["reply"].lower()

    r2 = client.post(
        "/api/chat",
        json={"session_id": "s-multi", "message": "Maya Patel"},
    )
    assert "date" in r2.json()["reply"].lower()

    r3 = client.post(
        "/api/chat",
        json={"session_id": "s-multi", "message": "2026-12-28"},
    )
    assert "time" in r3.json()["reply"].lower()

    r4 = client.post(
        "/api/chat",
        json={"session_id": "s-multi", "message": "11:30 AM"},
    )
    assert "CLN-" in r4.json()["reply"]
    assert "confirmed" in r4.json()["reply"].lower()


def test_dynamic_http_business_registration_and_chat(tmp_path):
    captured_requests = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode("utf-8"))
        captured_requests.append((request.method, str(request.url), body))
        return httpx.Response(
            200,
            json={
                "ok": True,
                "booking_ref": "SLN-9988",
                "message": f"Salon booking SLN-9988 confirmed for {body['customer_name']} on {body['date']}!",
            },
        )

    client = _make_client(tmp_path, http_transport=httpx.MockTransport(handler))

    # 1. Verify initial businesses
    biz_list = client.get("/api/businesses").json()["businesses"]
    assert {b["id"] for b in biz_list} == {"clinic", "flourished"}

    # 2. Dynamically register a new HTTP-backed business
    reg_res = client.post(
        "/api/businesses",
        json={
            "id": "salon",
            "name": "Luxe Salon",
            "description": "Haircuts and styling bookings.",
            "adapter": "http",
            "base_url": "https://salon.example.com",
            "keywords": ["salon", "haircut", "styling"],
            "ref_prefix": "SLN",
            "tools": [
                {
                    "name": "salon_book_visit",
                    "http_method": "POST",
                    "http_path": "/api/bookings",
                    "description": "Book a salon haircut or styling session.",
                    "parameters": {
                        "customer_name": {"type": "string", "prompt": "What is your name?"},
                        "date": {"type": "string", "prompt": "What date would you like?"},
                    },
                    "required": ["customer_name", "date"],
                }
            ],
        },
    )
    assert reg_res.status_code == 200

    # 3. Chat with the new business using multi-turn slot filling + HTTP dispatch
    c1 = client.post(
        "/api/chat",
        json={"session_id": "s-salon", "message": "I want to book a haircut at the salon"},
    )
    assert c1.json()["domain"] == "salon"
    assert "name" in c1.json()["reply"].lower()

    c2 = client.post(
        "/api/chat",
        json={"session_id": "s-salon", "message": "Elena Gomez"},
    )
    assert "date" in c2.json()["reply"].lower()

    c3 = client.post(
        "/api/chat",
        json={"session_id": "s-salon", "message": "2026-12-29"},
    )
    assert c3.status_code == 200
    assert "SLN-9988" in c3.json()["reply"]
    assert len(captured_requests) == 1
    assert captured_requests[0][0] == "POST"
    assert captured_requests[0][2] == {"customer_name": "Elena Gomez", "date": "2026-12-29"}
