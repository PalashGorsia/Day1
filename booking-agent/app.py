"""HTTP API + web chat page.
Run:  uvicorn app:app --reload     then open http://localhost:8000"""
from pathlib import Path

from fastapi import FastAPI
from fastapi.responses import FileResponse
from pydantic import BaseModel

from agent import BookingAgent

app = FastAPI(title="Booking Agent")
agent = BookingAgent()


class ChatIn(BaseModel):
    message: str
    session_id: str | None = None


@app.post("/chat")
def chat(body: ChatIn):
    session = agent.get_session(body.session_id)
    out = agent.chat(session, body.message)
    out.pop("trace")          # keep the API response small; tools_used shows what ran
    return out


@app.get("/")
def home():
    return FileResponse(Path(__file__).parent / "static" / "index.html")


@app.get("/health")
def health():
    return {"ok": True}
