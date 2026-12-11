"""Web UI for the clinic agent.

    python web_app.py            # then open http://127.0.0.1:8000

Each browser connection gets its own MCP host + agent. Events go over a
WebSocket so the agent can ask for approval mid-task:

  browser -> server  {"type": "message", "text": ...}
                     {"type": "approval", "id": ..., "allow": true|false}
  server -> browser  {"type": "ready", "tools": [...]}
                     {"type": "tool", "name", "args", "ok"}
                     {"type": "approval_request", "id", "name", "args"}
                     {"type": "reply", "text"} | {"type": "error", "text"}
                     {"type": "busy", "value": bool}
"""

from __future__ import annotations

import asyncio
import json
import uuid
from pathlib import Path

import anthropic
import openai
import uvicorn
from dotenv import load_dotenv
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse

from framework import MCPHost, load_server_configs, make_agent

ROOT = Path(__file__).parent
NEEDS_APPROVAL = {"book_appointment", "cancel_appointment"}
BOOKINGS_FILE = ROOT / "servers" / "data" / "appointments.json"
CLINIC_FILE = ROOT / "servers" / "data" / "clinic.json"

load_dotenv()
app = FastAPI(title="Clinic Agent")


@app.get("/")
def index():
    return FileResponse(ROOT / "web" / "index.html")


@app.get("/api/clinic")
def clinic():
    data = json.loads(CLINIC_FILE.read_text())
    return {"clinic": data["clinic"], "departments": data["departments"]}


@app.get("/api/appointments")
def appointments():
    """Staff view of all bookings, newest first."""
    rows = json.loads(BOOKINGS_FILE.read_text()) if BOOKINGS_FILE.exists() else []
    return sorted(rows, key=lambda b: b["created_at"], reverse=True)


@app.websocket("/ws")
async def chat(ws: WebSocket):
    await ws.accept()
    pending: dict[str, asyncio.Future[bool]] = {}
    inbox: asyncio.Queue[str] = asyncio.Queue()

    async def send(event: dict):
        await ws.send_json(event)

    async def approve(name: str, args: dict) -> bool:
        req_id = uuid.uuid4().hex[:8]
        fut = asyncio.get_running_loop().create_future()
        pending[req_id] = fut
        await send({"type": "approval_request", "id": req_id, "name": name, "args": args})
        try:
            return await fut
        finally:
            pending.pop(req_id, None)

    def on_tool(name, args, output, is_error):
        asyncio.create_task(send({"type": "tool", "name": name, "args": args, "ok": not is_error}))

    async def reader():
        # Reads the socket all the time, so approvals arrive while the agent is busy.
        try:
            while True:
                msg = await ws.receive_json()
                if msg.get("type") == "message" and msg.get("text", "").strip():
                    await inbox.put(msg["text"].strip())
                elif msg.get("type") == "approval" and msg.get("id") in pending:
                    fut = pending[msg["id"]]
                    if not fut.done():
                        fut.set_result(bool(msg.get("allow")))
        finally:
            # Browser gone: treat any open approval as declined so the agent can stop.
            for fut in pending.values():
                if not fut.done():
                    fut.set_result(False)

    servers = load_server_configs(ROOT / "mcp_servers.json")
    reader_task = asyncio.create_task(reader())
    try:
        async with MCPHost(servers, approval=approve, approval_required=NEEDS_APPROVAL,
                           log_dir=ROOT / "logs") as host:
            try:
                agent = make_agent(host, (ROOT / "playbooks" / "clinic.md").read_text(), on_tool)
            except ValueError as e:  # e.g. missing key
                await send({"type": "error", "text": str(e)})
                return
            provider = agent.label
            await send({"type": "ready", "tools": [t["name"] for t in host.tools],
                        "model": f"{provider} {agent.model or '(auto)'}"})

            while True:
                get_msg = asyncio.create_task(inbox.get())
                done, _ = await asyncio.wait({get_msg, reader_task},
                                             return_when=asyncio.FIRST_COMPLETED)
                if reader_task in done:  # browser went away
                    get_msg.cancel()
                    break
                text = get_msg.result()
                await send({"type": "busy", "value": True})
                turn_start = len(agent.messages)
                try:
                    reply = await agent.chat(text)
                    await send({"type": "reply", "text": reply, "model": f"{provider} {agent.model}"})
                except (WebSocketDisconnect, RuntimeError):
                    raise
                except Exception as e:
                    # Drop the failed turn, keep earlier ones, and tell the user why.
                    del agent.messages[turn_start:]
                    await send({"type": "error", "text": _explain(e, agent.label)})
                finally:
                    await send({"type": "busy", "value": False})
    except (WebSocketDisconnect, RuntimeError):  # RuntimeError: send after close
        pass
    finally:
        reader_task.cancel()


def _explain(e: Exception, who: str = "LLM") -> str:
    no_key = ("No Anthropic API key found. Set ANTHROPIC_API_KEY (or add it to a .env file "
              "in the project folder) and restart the server.")
    if isinstance(e, anthropic.AuthenticationError):
        return "The Anthropic API key was rejected. Check ANTHROPIC_API_KEY and restart the server."
    if isinstance(e, TypeError) and "authentication" in str(e).lower():
        return no_key
    if isinstance(e, openai.AuthenticationError):
        return f"The {who} API key was rejected. Check the key in .env and restart the server."
    if isinstance(e, openai.NotFoundError):
        return f"{who} model not found: {e.message}. Set the model variable in .env (see .env.example)."
    if isinstance(e, openai.RateLimitError):
        return f"Rate limited by {who} (free-tier limits may be used up). Wait a moment and try again."
    if isinstance(e, openai.APIConnectionError):
        return f"Could not reach the {who} API. Check your internet connection."
    if isinstance(e, openai.APIStatusError):
        return f"{who} API error ({e.status_code}): {e.message}"
    if isinstance(e, ValueError):
        return str(e)
    if isinstance(e, anthropic.RateLimitError):
        return "Rate limited by the Claude API. Wait a moment and try again."
    if isinstance(e, anthropic.APIConnectionError):
        return "Could not reach the Claude API. Check your internet connection."
    if isinstance(e, anthropic.APIStatusError):
        return f"Claude API error ({e.status_code}): {e.message}"
    return f"Unexpected error: {e}"


if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=8000)
