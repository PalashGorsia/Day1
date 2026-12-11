"""Web chat UI for the booking agent. This app is the MCP host.

    .venv/bin/python web_app.py        then open http://127.0.0.1:8765

It starts one MCP server per runtime (clinic / florist / auto) over stdio,
keeps one conversation per browser tab, and pauses for Allow / Decline in
the page before any booking, cancellation or order runs.
Model: set LLM_PROVIDER (claude, ollama, groq, gemini, openrouter) - see llm.py.
"""

from __future__ import annotations

import contextlib
import os
import uuid

import uvicorn
from mcp import ClientSession
from mcp.client.stdio import stdio_client
from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import FileResponse, JSONResponse
from starlette.routing import Route

from core import HERE, Conversation, load_tools, server_params
from llm import LLMError, make_backend

APPS = ("clinic", "florist", "auto")
sessions: dict[str, ClientSession] = {}   # app -> MCP session
tools: dict[str, list[dict]] = {}         # app -> tool list
chats: dict[str, Conversation] = {}
try:
    backend = make_backend()
except LLMError as e:
    raise SystemExit(str(e))


async def api_chat(request: Request) -> JSONResponse:
    body = await request.json()
    chat_id, app, text = body.get("chat_id"), body.get("app", "auto"), (body.get("message") or "").strip()
    if app not in APPS or not text:
        return JSONResponse({"error": "Bad request."}, status_code=400)
    convo = chats.get(chat_id)
    if convo is None or convo.app != app:
        chat_id = uuid.uuid4().hex
        convo = chats[chat_id] = Conversation(app, backend, sessions[app], tools[app])
    try:
        return JSONResponse({"chat_id": chat_id, "events": await convo.send(text)})
    except LLMError as e:
        return JSONResponse({"error": str(e)}, status_code=502)


async def api_approve(request: Request) -> JSONResponse:
    body = await request.json()
    convo = chats.get(body.get("chat_id"))
    if convo is None:
        return JSONResponse({"error": "Conversation not found - start a new one."}, status_code=404)
    try:
        return JSONResponse({"events": await convo.decide(bool(body.get("approved")))})
    except LLMError as e:
        return JSONResponse({"error": str(e)}, status_code=502)


async def api_info(request: Request) -> JSONResponse:
    return JSONResponse({"model": backend.label, "tools": {a: [t["name"] for t in tools[a]] for a in APPS}})


async def index(request: Request) -> FileResponse:
    return FileResponse(HERE / "web" / "index.html")


@contextlib.asynccontextmanager
async def lifespan(app):
    async with contextlib.AsyncExitStack() as stack:
        for name in APPS:
            read, write = await stack.enter_async_context(stdio_client(server_params(name)))
            session = await stack.enter_async_context(ClientSession(read, write))
            await session.initialize()
            sessions[name], tools[name] = session, await load_tools(session)
        print(f"Model: {backend.label}")
        print("MCP servers ready: " + ", ".join(f"{a} ({len(tools[a])} tools)" for a in APPS))
        yield


app = Starlette(
    routes=[
        Route("/", index),
        Route("/api/info", api_info),
        Route("/api/chat", api_chat, methods=["POST"]),
        Route("/api/approve", api_approve, methods=["POST"]),
    ],
    lifespan=lifespan,
)

if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=int(os.environ.get("PORT", "8765")))
