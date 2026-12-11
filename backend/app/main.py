from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from app.agents_flow import run_chat_message, start_session
from app.config import get_settings
from app.db import get_db, mongo, seed_demo_data
from app.services import ServiceError


class ChatMessageIn(BaseModel):
    session_id: str
    message: str = Field(..., min_length=1, max_length=1500)


@asynccontextmanager
async def lifespan(app: FastAPI):
    db = await mongo.connect()
    await seed_demo_data(db)
    yield
    await mongo.close()


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(
        title="Multi-Agent Chatbot Demo (Orders + Appointments)",
        version="1.0.0",
        lifespan=lifespan,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.exception_handler(ServiceError)
    async def handle_service_error(request: Request, exc: ServiceError) -> JSONResponse:
        return JSONResponse(status_code=exc.status_code, content={"detail": exc.message})

    @app.get("/api/health")
    async def health() -> dict[str, Any]:
        get_settings.cache_clear()
        current_settings = get_settings()
        db_ok = False
        if mongo.db is not None:
            try:
                await mongo.db.command("ping")
                db_ok = True
            except Exception:
                db_ok = False
        has_key = bool(current_settings.resolved_api_key)
        return {
            "status": "ok" if db_ok else "degraded",
            "llm_configured": has_key,
            "model": current_settings.resolved_model,
        }

    @app.post("/api/chat/start")
    async def chat_start() -> dict[str, Any]:
        return await start_session(get_db())

    @app.post("/api/chat/message")
    async def chat_message(payload: ChatMessageIn) -> dict[str, Any]:
        return await run_chat_message(get_db(), payload.session_id, payload.message)

    @app.get("/api/demo-data")
    async def live_mongo_snapshot() -> dict[str, Any]:
        """Read-only live view of MongoDB collections so presenters can show how data updates."""
        db = get_db()
        providers = await db["providers"].find({}, {"_id": 0}).sort("provider_id", 1).to_list(length=20)
        prov_map = {p["provider_id"]: p for p in providers}
        slots = await db["slots"].find({}, {"_id": 0}).sort("slot_id", 1).to_list(length=50)
        for s in slots:
            prov = prov_map.get(s["provider_id"], {})
            s["provider_name"] = prov.get("name", s["provider_id"])
            s["specialty"] = prov.get("specialty", "")
        return {
            "items": await db["items"].find({}, {"_id": 0}).sort("item_id", 1).to_list(length=50),
            "orders": await db["orders"].find({}, {"_id": 0}).sort("created_at", -1).to_list(length=20),
            "providers": providers,
            "slots": slots,
            "appointments": await db["appointments"].find({}, {"_id": 0}).sort("created_at", -1).to_list(length=20),
        }

    @app.post("/api/demo-reset")
    async def reset_demo() -> dict[str, Any]:
        """Reset demo collections back to initial stock and open slots."""
        db = get_db()
        for col in ["items", "orders", "providers", "slots", "appointments", "chat_sessions"]:
            await db[col].delete_many({})
        await seed_demo_data(db)
        return {"ok": True}

    return app


app = create_app()
