"""REST API."""
from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request

from config.business_profiles import SUPPORTED_BUSINESSES, load_profile
from models.schemas import ChatRequest, ChatResponse, CreateSessionRequest
from services import booking_service, catalog_service, session_service

router = APIRouter(prefix="/api")


def _agent(request: Request):
    return request.app.state.agent


@router.get("/health")
def health(request: Request):
    agent = _agent(request)
    return {"status": "ok", "llm_provider": agent.provider, "llm_model": agent.model,
            "mock_llm": agent.provider == "mock"}


@router.get("/businesses")
def businesses():
    out = []
    for b in SUPPORTED_BUSINESSES:
        p = load_profile(b)
        out.append({"id": b, "name": p["display_name"], "tagline": p["tagline"], "opening_hours": p["opening_hours"],
                    "services": [{"id": s["id"], "name": s["name"], "category": s["category"],
                                  "duration_minutes": s["duration_minutes"]} for s in catalog_service.list_services(b)]})
    return out


@router.post("/sessions")
def create_session(body: CreateSessionRequest, request: Request):
    session = session_service.create_session(body.business_type)
    welcome = _agent(request).welcome(body.business_type)
    session_service.add_message(session["id"], "assistant", welcome, {"welcome": True})
    return {"session": session, "messages": session_service.get_messages(session["id"])}


@router.get("/sessions")
def list_sessions():
    return session_service.list_sessions()


@router.get("/sessions/{session_id}")
def get_session(session_id: str, request: Request):
    session = session_service.get_session(session_id)
    if not session:
        raise HTTPException(404, "Session not found")
    return {"session": session, "messages": session_service.get_messages(session_id),
            "state": _agent(request).state(session_id)}


@router.post("/chat", response_model=ChatResponse)
def chat(body: ChatRequest, request: Request):
    if not session_service.get_session(body.session_id):
        raise HTTPException(404, "Session not found — start a new conversation.")
    return _agent(request).chat(body.session_id, body.message.strip(), body.business_type, body.simulate_api_failures)


@router.get("/appointments")
def appointments(limit: int = 100):
    """Read-only view used to verify that bookings are persisted in SQLite."""
    return booking_service.list_bookings(limit)


@router.get("/appointments/{booking_id}")
def appointment(booking_id: str):
    b = booking_service.get_booking(booking_id)
    if not b:
        raise HTTPException(404, "Booking not found")
    return b
