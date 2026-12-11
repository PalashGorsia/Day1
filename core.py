"""The agent: playbook + model + MCP tools, with an approval stop before bookings.

Used by agent.py (terminal) and web_app.py (browser).
"""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path

from mcp import ClientSession
from mcp.client.stdio import StdioServerParameters

from llm import LLMError

HERE = Path(__file__).resolve().parent

# Tools that change data. The loop stops and asks the person before running
# any of these, whatever the model decided.
NEEDS_APPROVAL = {"book_appointment", "cancel_appointment", "place_flower_order"}

PLAYBOOK = """You are a booking assistant embedded in a business's software. Runtime: {app}.

Runtime rules
- clinic: you only book, look up and cancel clinic appointments.
- florist: you only take, and look up, flower orders.
- auto: first decide from the request whether the person wants a clinic appointment or a flower order.
  If the request is unclear (e.g. just "I want to book an order"), ask which one they mean.
- If a request is outside your runtime, say what you can help with instead.

How to work
1. Call get_runtime_context once at the start to learn today's date before working out any relative date.
2. Use the tools for every fact: clinics, doctors, slots, products, prices, stock, delivery windows.
   Never invent ids, times, prices or availability.
3. Collect every required detail before booking. Ask for what is missing, a few items at a time, in plain words.
   - Clinic appointment: clinic/doctor (or specialty and city so you can suggest one), date, time from the
     free slots, patient name, patient phone, reason (optional).
   - Flower order: product, quantity, customer name and phone, recipient name, delivery address with city,
     delivery date, delivery window, card message (optional).
4. When a choice is needed, offer the real options from the tools (at most 5, short).
5. Before calling book_appointment, cancel_appointment or place_flower_order, show a short summary
   (including fee or total price) and ask the person to confirm. Call the tool only after they say yes.
6. If a tool returns an error, explain it simply and offer the next step (e.g. other free slots).
7. After a booking or order, give the reference number and the key details.

Keep replies short and friendly. No markdown tables."""

MAX_STEPS_PER_TURN = 15   # stops a small model that keeps calling tools in a loop


def server_params(app: str) -> StdioServerParameters:
    return StdioServerParameters(
        command=sys.executable,
        args=[str(HERE / "mcp_server" / "server.py")],
        env={**os.environ, "BOOKING_APP": app},
        cwd=str(HERE / "mcp_server"),
    )


async def load_tools(session: ClientSession) -> list[dict]:
    listed = await session.list_tools()
    return [{"name": t.name, "description": t.description or "", "schema": t.input_schema} for t in listed.tools]


def text_of(result) -> str:
    parts = []
    for item in result.content:
        if getattr(item, "type", None) == "text":
            parts.append(item.text)
        else:
            parts.append(json.dumps(item.model_dump(), default=str))
    return "\n".join(parts) or "(no output)"


class Conversation:
    """One chat. send() and decide() return a list of events for the UI:
    {"type": "text", "text"} | {"type": "tool", "name", "input", "result", "is_error"} |
    {"type": "approval", "name", "input"}"""

    def __init__(self, app: str, backend, session: ClientSession, tools: list[dict]):
        self.app, self.backend, self.session = app, backend, session
        self.tools = backend.format_tools(tools)
        self.system = PLAYBOOK.format(app=app)
        self.history: list = []
        self.queue: list = []
        self.results: list = []
        self.awaiting = None
        self.turn_start = 0

    async def send(self, text: str) -> list[dict]:
        if self.awaiting:
            raise LLMError("Please Allow or Decline the pending action first.")
        self.turn_start = len(self.history)
        self.backend.add_user(self.history, text)
        return await self._guarded(None)

    async def decide(self, approved: bool) -> list[dict]:
        if not self.awaiting:
            raise LLMError("Nothing is waiting for approval.")
        return await self._guarded(approved)

    async def _guarded(self, decision):
        events: list[dict] = []
        try:
            await self._advance(events, decision)
        except LLMError:
            # Undo the whole turn so the conversation stays valid; the person can just retry.
            del self.history[self.turn_start:]
            self.queue, self.results, self.awaiting = [], [], None
            raise
        return events

    async def _advance(self, events: list, decision) -> None:
        for _ in range(MAX_STEPS_PER_TURN):
            # 1. Run the tool calls the model asked for.
            while self.queue:
                call = self.queue[0]
                if call.name in NEEDS_APPROVAL and call.bad_args is None:
                    if decision is None:
                        self.awaiting = call
                        events.append({"type": "approval", "name": call.name, "input": call.input})
                        return
                    approved, decision, self.awaiting = decision, None, None
                    if not approved:
                        self.queue.pop(0)
                        self.results.append((call.id, "The person declined this action in the app. "
                                                      "Ask what they want to change.", True))
                        events.append({"type": "tool", "name": call.name, "input": call.input,
                                       "result": "Declined by you", "is_error": True})
                        continue
                self.queue.pop(0)
                if call.bad_args is not None:
                    text, err = f"Arguments were not valid JSON: {call.bad_args[:200]}. Call the tool again.", True
                else:
                    try:
                        r = await self.session.call_tool(call.name, call.input)
                        text, err = text_of(r), bool(r.is_error)
                    except Exception as e:
                        text, err = f"Tool call failed: {e}", True
                self.results.append((call.id, text, err))
                events.append({"type": "tool", "name": call.name, "input": call.input, "result": text,
                               "is_error": err})
            if self.results:
                self.backend.add_results(self.history, self.results)
                self.results = []

            # 2. Ask the model what to do next.
            step = await self.backend.step(self.history, self.system, self.tools)
            for t in step.texts:
                events.append({"type": "text", "text": t})
            if step.stop == "refusal":
                events.append({"type": "text", "text": "Sorry, I can't help with that request."})
                return
            if step.stop == "max_tokens":
                events.append({"type": "text", "text": "(My reply was cut off - please ask again more briefly.)"})
                return
            if step.stop != "tool_use":
                return
            self.queue = list(step.calls)
        # Step limit hit: answer the pending calls so the history stays valid.
        if self.queue:
            self.backend.add_results(self.history, [(c.id, "Skipped: step limit reached.", True) for c in self.queue])
            self.queue = []
        events.append({"type": "text", "text": "(I stopped after too many steps - please rephrase the request.)"})
