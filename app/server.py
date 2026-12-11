"""FastAPI server exposing the Gemini-powered interactive booking agent."""

from __future__ import annotations

import os
from pathlib import Path
from typing import Literal

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from app.agent import InteractiveBookingAgent
from app.database import BookingDatabase

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")

STATIC_DIR = Path(__file__).resolve().parent / "static"

db = BookingDatabase()
agent = InteractiveBookingAgent(db=db)

app = FastAPI(
    title="Smart Booking Assistant (Gemini)",
    description="Unified Gemini-powered Clinic Appointment & Florist Order agent.",
    version="2.0.0",
)
app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")


class ChatRequest(BaseModel):
    message: str = Field(..., min_length=1)
    session_id: str | None = None
    runtime_env: Literal["auto", "clinic", "florist"] = "auto"


class ResetSessionRequest(BaseModel):
    session_id: str
    runtime_env: Literal["auto", "clinic", "florist"] = "auto"


@app.get("/")
def serve_ui() -> FileResponse:
    return FileResponse(STATIC_DIR / "index.html")


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/api/chat")
def chat_endpoint(req: ChatRequest) -> dict:
    try:
        return agent.chat(
            message=req.message,
            session_id=req.session_id,
            runtime_env=req.runtime_env,
        )
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@app.post("/api/session/reset")
def reset_session(req: ResetSessionRequest) -> dict:
    sess = agent.reset_session(req.session_id, runtime_env=req.runtime_env)
    return {"session_id": sess.session_id, "runtime_env": sess.runtime_env}


@app.get("/api/state")
def get_state() -> dict:
    return {
        "snapshot": db.snapshot(),
        "playbooks": agent.playbooks,
        "gemini_configured": bool(os.getenv("GEMINI_API_KEY")),
        "gemini_model": os.getenv("GEMINI_MODEL", "gemini-3.5-flash"),
    }
