"""FastAPI app: REST endpoints for the booking flow plus an agent chat endpoint."""

import logging
from contextlib import asynccontextmanager
from datetime import date

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware

from backend import repository
from backend.agent.graph import chat
from backend.agent.llm import LLMConfigError
from backend.config import get_settings
from backend.db import init_db
from backend.schemas import (
    Appointment,
    BookingRequest,
    ChatRequest,
    ChatResponse,
    Doctor,
    Slot,
    Specialty,
    SpecialtySuggestion,
)

logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(_: FastAPI):
    init_db()
    yield


app = FastAPI(title="Clinic Appointment Booking", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=get_settings().cors_origins,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
def health() -> dict:
    return {"status": "ok"}


@app.get("/specialties", response_model=list[Specialty])
def get_specialties():
    return repository.list_specialties()


@app.get("/specialties/suggest", response_model=list[SpecialtySuggestion])
def suggest_specialties(symptoms: str = Query(min_length=2)):
    return repository.suggest_specialties(symptoms)


@app.get("/doctors", response_model=list[Doctor])
def get_doctors(specialty: str | None = None):
    return repository.list_doctors(specialty)


@app.get("/doctors/{doctor_id}/slots", response_model=list[Slot])
def get_slots(doctor_id: int, day: date | None = Query(None, alias="date")):
    return repository.list_available_slots(doctor_id, day)


@app.post("/appointments", response_model=Appointment, status_code=201)
def create_appointment(request: BookingRequest):
    try:
        return repository.book_slot(request)
    except repository.SlotUnavailableError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@app.get("/appointments", response_model=list[Appointment])
def get_appointments(phone: str = Query(pattern=r"^\+?[0-9]{7,15}$")):
    return repository.list_appointments(phone)


@app.post("/chat", response_model=ChatResponse)
def chat_with_agent(request: ChatRequest):
    try:
        return ChatResponse(reply=chat(request.session_id, request.message))
    except LLMConfigError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:  # upstream model/provider errors
        logger.exception("Agent call failed")
        if getattr(exc, "status_code", None) == 429:
            raise HTTPException(
                status_code=503,
                detail="The assistant is busy right now. Please try again in a few seconds.",
            ) from exc
        reason = str(exc).splitlines()[0][:200]
        raise HTTPException(
            status_code=502,
            detail=(
                "The assistant is unavailable right now. You can still book using "
                f"'Book step by step'. ({reason})"
            ),
        ) from exc
