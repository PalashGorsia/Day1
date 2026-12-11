"""Web chat for the booking agent: `uvicorn server:app` then open http://localhost:8000"""
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel

from agent import db
from agent.runner import Agent

WEB = Path(__file__).parent / "web"
agents: dict[str, Agent] = {}   # one conversation per browser session
app = FastAPI()


class Chat(BaseModel):
    session: str
    message: str


@app.get("/")
def index():
    return FileResponse(WEB / "index.html")


@app.post("/api/chat")
async def chat(req: Chat):
    if not req.message.strip() or len(req.session) > 64:
        raise HTTPException(400, "bad request")
    agent = agents.setdefault(req.session, Agent())
    try:
        return {"reply": await agent.reply(req.message)}
    except Exception as e:
        raise HTTPException(502, f"LLM error: {type(e).__name__}: {str(e)[:200]}")


@app.get("/api/state")
def state():
    d = db.load()
    return {"appointments": d["appointments"], "orders": d["orders"]}
