"""Shared fixtures.

Everything here keeps the tests offline and deterministic:
  * clock         - freezes "now" (default Fri 2026-12-11 08:00) for both domains
  * isolated_data - points every JsonStore at a temp folder, so data/ is never touched
  * fake_claude   - a scripted stand-in for the Anthropic client
  * answers       - scripted replies for input() (the confirmation prompt)
"""

import builtins
from datetime import date as real_date, datetime as real_datetime
from types import SimpleNamespace as NS

import pytest

import agent as agent_module
from domains import clinic, flower_shop

FRIDAY_8AM = real_datetime(2026, 12, 11, 8, 0)


# ---------- clock ----------

class Clock:
    def __init__(self, now: real_datetime):
        self.now = now

    def set(self, *args):
        self.now = real_datetime(*args)


@pytest.fixture
def clock(monkeypatch):
    c = Clock(FRIDAY_8AM)

    class FakeDate(real_date):
        @classmethod
        def today(cls):
            return c.now.date()

    class FakeDatetime(real_datetime):
        @classmethod
        def now(cls, tz=None):
            return c.now

    for module in (clinic, flower_shop):
        monkeypatch.setattr(module, "date", FakeDate)
        monkeypatch.setattr(module, "datetime", FakeDatetime)
    return c


# ---------- storage ----------

@pytest.fixture(autouse=True)
def isolated_data(tmp_path, monkeypatch):
    monkeypatch.setattr(clinic.store, "path", tmp_path / "clinic_appointments.json")
    monkeypatch.setattr(flower_shop.store, "path", tmp_path / "flower_orders.json")
    return tmp_path


# ---------- fake Claude ----------

def text(t):
    return NS(type="text", text=t)


def thinking():
    return NS(type="thinking", thinking="")


def tool_use(name, args, id=None):
    return NS(type="tool_use", id=id or f"toolu_{name}", name=name, input=args)


def reply(stop_reason, *blocks):
    return NS(stop_reason=stop_reason, content=list(blocks))


class FakeClaude:
    """Returns scripted responses in order and records every request."""

    def __init__(self, responses):
        self.responses = list(responses)
        self.requests = []
        self.beta = NS(messages=NS(create=self._create))

    def _create(self, **kwargs):
        # Snapshot the history: the agent keeps appending to the same list.
        self.requests.append({**kwargs, "messages": list(kwargs["messages"])})
        if not self.responses:
            raise AssertionError("FakeClaude ran out of scripted responses")
        return self.responses.pop(0)


@pytest.fixture
def fake_claude(monkeypatch):
    """Call fake_claude([...responses]) to get the fake; BookingAgent will use it."""
    holder = {}

    def install(responses):
        holder["fake"] = FakeClaude(responses)
        return holder["fake"]

    monkeypatch.setattr(agent_module.anthropic, "Anthropic", lambda *a, **k: holder["fake"])
    return install


# ---------- console input ----------

@pytest.fixture
def answers(monkeypatch):
    """Call answers("y", "n", ...) to script input(); prompts are recorded in .prompts."""
    state = NS(queue=[], prompts=[])

    def fake_input(prompt=""):
        state.prompts.append(prompt)
        if not state.queue:
            raise AssertionError(f"Unexpected input() call: {prompt!r}")
        value = state.queue.pop(0)
        if isinstance(value, BaseException):
            raise value
        return value

    def script(*values):
        state.queue.extend(values)
        return state

    monkeypatch.setattr(builtins, "input", fake_input)
    return script
