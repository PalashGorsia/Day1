import os
import sys
import tempfile
from pathlib import Path

import pytest

BACKEND = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND))

_tmp = tempfile.mkdtemp(prefix="booking-test-")
os.environ["DATABASE_PATH"] = os.path.join(_tmp, "test.db")
os.environ["CHECKPOINT_DB_PATH"] = os.path.join(_tmp, "ckpt.db")
os.environ.setdefault("LLM_PROVIDER", "mock")
os.environ["LOG_JSON"] = "false"
os.environ["LOG_LEVEL"] = "WARNING"


@pytest.fixture(scope="session")
def client():
    from fastapi.testclient import TestClient

    import main

    with TestClient(main.app) as c:
        yield c


class Conversation:
    def __init__(self, client, business=None):
        self.client = client
        self.business = business
        r = client.post("/api/sessions", json={"business_type": business}).json()
        self.sid = r["session"]["id"]
        self.last = None
        print(f"\n=== new conversation ({business}) ===\nAGENT: {r['messages'][0]['content']}")

    def say(self, text, business=None, fail=0):
        if business:
            self.business = business
        # The UI has a single chat and never sends a business: the agent infers it.
        resp = self.client.post("/api/chat", json={"session_id": self.sid, "message": text,
                                                   "business_type": business, "simulate_api_failures": fail})
        assert resp.status_code == 200, resp.text
        self.last = resp.json()
        self.business = self.last["business_type"] or self.business
        tools = ", ".join(f"{t['name']}{'' if t['ok'] else '✗'}" for t in self.last["tool_trace"])
        print(f"USER : {text}\n  [tools: {tools}]\nAGENT: {self.last['reply']}\n")
        return self.last

    @property
    def tools(self):
        return [t["name"] for t in self.last["tool_trace"]]


@pytest.fixture
def convo(client):
    return lambda business=None: Conversation(client, business)
