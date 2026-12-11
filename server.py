"""Web chat for the agent.  Run:  .venv/bin/uvicorn server:app --port 8000
Then open http://localhost:8000
"""

from pathlib import Path

import anthropic
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel

load_dotenv()

from agent.graph import build_graph, last_reply  # noqa: E402

app = FastAPI(title="General agent")
graph = build_graph()
PAGE = Path(__file__).parent / "web" / "index.html"


class ChatIn(BaseModel):
    thread_id: str
    message: str


@app.get("/")
def index() -> FileResponse:
    return FileResponse(PAGE)


@app.post("/api/chat")
def chat(body: ChatIn) -> dict:
    config = {"configurable": {"thread_id": body.thread_id}}
    steps = []
    try:
        for update in graph.stream({"messages": [{"role": "user", "content": body.message}]}, config, stream_mode="updates"):
            for node, data in update.items():
                if node == "router":
                    steps.append({"kind": "route", "text": data["domain"]})
                elif node == "tools":
                    steps += [{"kind": "result", "text": r["content"]} for r in data["messages"][0]["content"]]
                else:
                    steps += [{"kind": "call", "text": f"{b['name']}({', '.join(f'{k}={v!r}' for k, v in b['input'].items())})"}
                              for b in data["messages"][0]["content"] if b["type"] == "tool_use"]
    except anthropic.AuthenticationError:
        raise HTTPException(401, "Your Anthropic API key was rejected. Check ANTHROPIC_API_KEY in .env.")
    except anthropic.APIError as e:
        raise HTTPException(502, f"Claude API error: {e}")
    except TypeError as e:
        if "authentication" in str(e):
            raise HTTPException(401, "No Claude credentials found. Put ANTHROPIC_API_KEY=... in the .env file "
                                     "(or run `ant auth login`), then restart the server.")
        raise
    state = graph.get_state(config).values
    return {"domain": state["domain"], "reply": last_reply(state), "steps": steps}
