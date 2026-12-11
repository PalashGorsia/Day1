"""
CLINIC CHAT SERVER — run:  uvicorn main:app --reload   then open http://localhost:8000

  GET  /      -> the chat page (index.html)
  POST /chat  -> {"session_id": "...", "message": "..."}  ->  {"agent": "...", "reply": "..."}

Each browser tab gets its own session: its history and the agent currently talking.
"""

import os

from dotenv import load_dotenv

load_dotenv()  # reads OPENAI_API_KEY from .env

from agents import Runner  # noqa: E402
from fastapi import FastAPI  # noqa: E402
from fastapi.responses import FileResponse  # noqa: E402
from pydantic import BaseModel  # noqa: E402

from clinic_agents import orchestrator  # noqa: E402
from tools import PatientContext  # noqa: E402

app = FastAPI()
sessions = {}  # session_id -> {"agent", "history", "context"}  (in memory, resets on restart)


class ChatIn(BaseModel):
    session_id: str
    message: str


@app.get("/")
def page():
    return FileResponse("index.html")


@app.post("/chat")
async def chat(body: ChatIn):
    if os.getenv("OPENAI_API_KEY", "sk-your-key-here") == "sk-your-key-here":
        return {"agent": "System", "reply": "Add your real OpenAI API key to .env, then restart the server."}

    # Pretend the patient already logged in. In a real app this comes from authentication.
    s = sessions.setdefault(body.session_id, {"agent": orchestrator, "history": [],
                                              "context": PatientContext(patient_id="P001")})
    s["history"].append({"role": "user", "content": body.message})
    result = await Runner.run(s["agent"], s["history"], context=s["context"])

    s["agent"] = result.last_agent          # stay with the specialist after a handoff
    s["history"] = result.to_input_list()   # history now includes tool calls/results
    return {"agent": result.last_agent.name, "reply": result.final_output}
