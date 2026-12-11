"""End-to-end tests for the Gemini-only interactive Clinic & Florist booking agent."""

from __future__ import annotations

from datetime import date, timedelta
from pathlib import Path
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient

from app.agent import InteractiveBookingAgent
from app.database import BookingDatabase


class _FakeResponse:
    def __init__(self, payload: dict[str, Any], status_code: int = 200) -> None:
        self._payload = payload
        self.status_code = status_code
        self.is_error = status_code >= 400
        self.text = str(payload)

    def json(self) -> dict[str, Any]:
        return self._payload


class _FakeHttpxClient:
    """Deterministic fake httpx.Client driving Gemini function-calling responses."""

    def __init__(self, scripted_turns: list[list[dict[str, Any]] | tuple[int, dict[str, Any]]]) -> None:
        self._responses = list(scripted_turns)

    def __enter__(self) -> _FakeHttpxClient:
        return self

    def __exit__(self, *args: object) -> None:
        return None

    def post(self, url: str, **kwargs: Any) -> _FakeResponse:
        assert "x-goog-api-key" in kwargs.get("headers", {})
        nxt = self._responses.pop(0)
        if isinstance(nxt, tuple):
            status_code, payload = nxt
            return _FakeResponse(payload, status_code=status_code)
        return _FakeResponse({"candidates": [{"content": {"parts": nxt}}]})


@pytest.fixture()
def temp_agent(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> InteractiveBookingAgent:
    monkeypatch.setenv("GEMINI_API_KEY", "test-gemini-key")
    db = BookingDatabase(tmp_path / "test_bookings.db")
    return InteractiveBookingAgent(db=db)


def test_requires_gemini_api_key_without_local_fallback(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    agent = InteractiveBookingAgent(BookingDatabase(tmp_path / "no_key.db"))
    with pytest.raises(RuntimeError, match="GEMINI_API_KEY"):
        agent.chat("Book a clinic appointment")


def test_gemini_ambiguous_intent_and_clarification(
    temp_agent: InteractiveBookingAgent, monkeypatch: pytest.MonkeyPatch
) -> None:
    fake = _FakeHttpxClient(
        [
            [{"functionCall": {"name": "set_conversation_context", "args": {"intent": "ambiguous"}}}],
            [{"text": "Would you like to book a Clinic Appointment or place a Flower Order?"}],
            [{"functionCall": {"name": "set_conversation_context", "args": {"intent": "florist"}}}],
            [{"functionCall": {"name": "list_flowers", "args": {}}}],
            [{"text": "Great! Which bouquet from our catalog would you like to order?"}],
        ]
    )
    monkeypatch.setattr(httpx, "Client", lambda **kw: fake)

    r1 = temp_agent.chat("I want to book an order")
    assert r1["provider_used"] == "gemini"
    assert r1["detected_intent"] is None
    assert r1["awaiting_intent_clarification"] is True

    r2 = temp_agent.chat("Flowers please", session_id=r1["session_id"])
    assert r2["detected_intent"] == "florist"
    assert r2["awaiting_intent_clarification"] is False
    assert r2["playbook"]["domain"] == "florist"


def test_gemini_clinic_validation_conflict_loop_and_booking(
    temp_agent: InteractiveBookingAgent, monkeypatch: pytest.MonkeyPatch
) -> None:
    tomorrow = (date.today() + timedelta(days=1)).isoformat()
    slots_conflict = {
        "patient_name": "Rahul Verma",
        "patient_phone": "9876543210",
        "doctor_name": "Dr. Ananya Sharma",
        "date": tomorrow,
        "time_slot": "10:30",
        "reason": "fever",
    }
    slots_valid = {**slots_conflict, "time_slot": "12:00"}

    fake = _FakeHttpxClient(
        [
            [{"functionCall": {"name": "validate_booking_inputs", "args": {"domain": "clinic", "slots": slots_conflict}}}],
            [{"text": f"10:30 on {tomorrow} is already booked. Would 12:00 work instead?"}],
            [{"functionCall": {"name": "validate_booking_inputs", "args": {"domain": "clinic", "slots": slots_valid}}}],
            [{"functionCall": {"name": "book_appointment", "args": slots_valid}}],
            [{"text": "Confirmed! Your clinic appointment is booked for 12:00."}],
        ]
    )
    monkeypatch.setattr(httpx, "Client", lambda **kw: fake)

    r1 = temp_agent.chat(f"Book Dr. Sharma on {tomorrow} at 10:30 for Rahul Verma, 9876543210, fever")
    assert r1["detected_intent"] == "clinic"
    assert r1["retry_count"] == 1
    assert any(e["field"] == "time_slot" for e in r1["validation_errors"])

    r2 = temp_agent.chat("12:00 works", session_id=r1["session_id"])
    assert r2["last_booking"] is not None
    booking_id = r2["last_booking"]["booking_id"]
    assert booking_id.startswith("APT-")
    saved = temp_agent.db.get_appointment(booking_id)
    assert saved is not None
    assert saved["time_slot"] == "12:00"
    assert any(t.get("step") == "post_action_verification" and t.get("verified") for t in r2["trace"])


def test_gemini_florist_stock_loop_and_domain_switch(
    temp_agent: InteractiveBookingAgent, monkeypatch: pytest.MonkeyPatch
) -> None:
    tomorrow = (date.today() + timedelta(days=1)).isoformat()
    bad_order = {
        "customer_name": "Priya Singh",
        "customer_phone": "9876543210",
        "flower_item": "Orchid Elegance Vase",
        "quantity": 99,
        "delivery_date": tomorrow,
        "delivery_address": "42 MG Road, Bangalore",
    }
    good_order = {**bad_order, "quantity": 2}

    fake = _FakeHttpxClient(
        [
            [{"functionCall": {"name": "list_doctors", "args": {"specialty": "Dermatologist"}}}],
            [{"text": "Dr. Rohan Mehta (Dermatologist) is available."}],
            [{"functionCall": {"name": "validate_booking_inputs", "args": {"domain": "florist", "slots": bad_order}}}],
            [{"text": "Only 5 units of Orchid Elegance Vase are in stock. How many would you like?"}],
            [{"functionCall": {"name": "validate_booking_inputs", "args": {"domain": "florist", "slots": good_order}}}],
            [{"functionCall": {"name": "create_flower_order", "args": good_order}}],
            [{"text": "Your flower order for 2 Orchid Elegance Vases is confirmed!"}],
        ]
    )
    monkeypatch.setattr(httpx, "Client", lambda **kw: fake)

    r1 = temp_agent.chat("Find a dermatologist")
    assert r1["detected_intent"] == "clinic"

    r2 = temp_agent.chat("Actually order 99 Orchid Elegance Vase for Priya Singh...", session_id=r1["session_id"])
    assert r2["detected_intent"] == "florist"
    assert r2["retry_count"] == 1
    assert any(e["field"] == "quantity" for e in r2["validation_errors"])

    r3 = temp_agent.chat("2", session_id=r1["session_id"])
    assert r3["last_booking"]["total_price"] == 120.0
    assert temp_agent.db.find_flower("Orchid Elegance Vase")["stock"] == 3


def test_gemini_429_falls_over_to_next_gemini_model(
    temp_agent: InteractiveBookingAgent, monkeypatch: pytest.MonkeyPatch
) -> None:
    fake = _FakeHttpxClient(
        [
            (429, {"error": {"code": 429, "message": "Quota exceeded"}}),
            [{"functionCall": {"name": "list_doctors", "args": {}}}],
            [{"text": "We have 4 doctors available."}],
        ]
    )
    monkeypatch.setattr(httpx, "Client", lambda **kw: fake)

    res = temp_agent.chat("Show available doctors")
    assert res["detected_intent"] == "clinic"
    assert "4 doctors" in res["reply"]
    assert any(t.get("model") == "gemini-3.5-flash-lite" for t in res["trace"] if t["step"] == "llm_response")


def test_runtime_env_blocks_cross_domain_tool(temp_agent: InteractiveBookingAgent) -> None:
    res = temp_agent.tools.execute("list_flowers", {}, runtime_env="clinic")
    assert res["ok"] is False
    assert "blocked" in res["error"]


def test_fastapi_endpoints(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import app.server as server_module

    monkeypatch.setenv("GEMINI_API_KEY", "test-gemini-key")
    test_db = BookingDatabase(tmp_path / "api_test.db")
    monkeypatch.setattr(server_module, "db", test_db)
    monkeypatch.setattr(server_module, "agent", InteractiveBookingAgent(db=test_db))

    fake = _FakeHttpxClient(
        [
            [{"functionCall": {"name": "list_flowers", "args": {}}}],
            [{"text": "We have Red Roses Bouquet, White Lilies Arrangement, and more."}],
        ]
    )
    monkeypatch.setattr(httpx, "Client", lambda **kw: fake)

    client = TestClient(server_module.app)

    home = client.get("/")
    assert home.status_code == 200
    assert "Smart Booking Assistant" in home.text
    assert 'role="tab"' not in home.text

    state = client.get("/api/state")
    assert state.status_code == 200
    assert state.json()["gemini_configured"] is True

    chat_res = client.post("/api/chat", json={"message": "What flowers do you have?"})
    assert chat_res.status_code == 200
    assert chat_res.json()["provider_used"] == "gemini"
    assert chat_res.json()["detected_intent"] == "florist"
