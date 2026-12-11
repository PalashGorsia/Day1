"""FastAPI entry point.  Run from backend/:  uvicorn main:app --reload --port 8000"""
from __future__ import annotations

import logging
import time
import uuid
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from agents.booking_agent import BookingAgent
from api.routes import router
from config.logging_config import configure_logging
from config.settings import get_settings
from database.seed import ensure_seeded

settings = get_settings()
configure_logging(settings.log_level, settings.log_json)
log = logging.getLogger("app")


@asynccontextmanager
async def lifespan(app: FastAPI):
    ensure_seeded()
    app.state.agent = BookingAgent()
    log.info("startup complete", extra={"llm_provider": app.state.agent.provider, "llm_model": app.state.agent.model})
    yield


app = FastAPI(title="Appointment Booking Agent", version="1.0.0", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=settings.cors_origin_list, allow_credentials=True,
                   allow_methods=["*"], allow_headers=["*"])


@app.middleware("http")
async def request_logging(request: Request, call_next):
    rid = uuid.uuid4().hex[:8]
    start = time.perf_counter()
    try:
        response = await call_next(request)
    except Exception:
        log.exception("unhandled error", extra={"request_id": rid, "path": request.url.path})
        return JSONResponse({"detail": "Internal server error", "request_id": rid}, status_code=500)
    log.info("request", extra={"request_id": rid, "method": request.method, "path": request.url.path,
                               "status": response.status_code, "ms": round((time.perf_counter() - start) * 1000)})
    return response


app.include_router(router)
