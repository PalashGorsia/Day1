from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
import httpx
from pydantic import BaseModel, Field

from app.agent.orchestrator import AgentOrchestrator
from app.config import settings
from app.database import init_db

BASE_DIR = Path(__file__).resolve().parent.parent
STATIC_DIR = BASE_DIR / "static"


class ChatRequest(BaseModel):
    session_id: str = Field(default="default", min_length=1)
    message: str = Field(..., min_length=1)


class ResetRequest(BaseModel):
    session_id: str = Field(default="default", min_length=1)


def create_app(
    db_path: str | None = None,
    force_mock: bool = False,
    businesses_config_path: str | None = None,
    http_transport: httpx.BaseTransport | None = None,
) -> FastAPI:
    init_db(db_path=db_path)
    orchestrator = AgentOrchestrator(
        db_path=db_path,
        force_mock=force_mock,
        businesses_config_path=businesses_config_path,
        http_transport=http_transport,
    )

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        init_db(db_path=db_path)
        yield

    application = FastAPI(
        title="Unified AI Booking Agent (Clinic & Flourished)",
        version="1.0.0",
        lifespan=lifespan,
    )
    application.state.orchestrator = orchestrator

    @application.get("/api/health")
    def health() -> dict[str, Any]:
        return {
            "status": "ok",
            "mode": orchestrator.active_mode,
            "model": settings.gemini_model if orchestrator.active_mode == "gemini" else "offline-mock",
        }

    @application.post("/api/chat")
    def chat(req: ChatRequest) -> dict[str, Any]:
        return orchestrator.chat(session_id=req.session_id, message=req.message)

    @application.post("/api/chat/reset")
    def reset_chat(req: ResetRequest) -> dict[str, str]:
        orchestrator.clear_session(req.session_id)
        return {"status": "cleared"}

    @application.get("/api/clinic/doctors")
    def get_doctors(specialty: str | None = None) -> dict[str, Any]:
        return {"doctors": orchestrator.clinic_service.list_doctors(specialty=specialty)}

    @application.get("/api/clinic/appointments")
    def get_appointments(patient_name: str | None = None) -> dict[str, Any]:
        return {"appointments": orchestrator.clinic_service.list_appointments(patient_name=patient_name)}

    @application.get("/api/flowers/catalog")
    def get_catalog(query: str | None = None) -> dict[str, Any]:
        return {"catalog": orchestrator.flower_service.list_catalog(query=query)}

    @application.get("/api/flowers/orders")
    def get_orders(customer_name: str | None = None) -> dict[str, Any]:
        return {"orders": orchestrator.flower_service.list_orders(customer_name=customer_name)}

    @application.get("/api/businesses")
    def list_businesses() -> dict[str, Any]:
        return {"businesses": orchestrator.registry.list_businesses()}

    @application.post("/api/businesses")
    def register_business(payload: dict[str, Any]) -> dict[str, Any]:
        try:
            biz = orchestrator.registry.register_business(payload, persist=True)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        return {"status": "registered", "business": biz}

    if STATIC_DIR.exists():
        application.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")

    @application.get("/")
    def index() -> FileResponse:
        return FileResponse(str(STATIC_DIR / "index.html"))

    return application


app = create_app()
