"""Booking agent: one assistant for the clinic and the flower shop.

Flow for every user message:
  1. Intelligence layer pre-checks (code): emergency triage + domain routing
  2. Agent loop (Claude): reason -> call tools -> read results -> repeat
  3. Writes only happen through confirm_action, after the user said yes
"""
import json
import uuid
from dataclasses import dataclass, field
from datetime import timedelta

from anthropic import Anthropic

import intelligence as intel
import tools_clinic
import tools_florist
import tools_shared
from config import CITY, CLINIC_NAME, MAX_STEPS, MODEL, SHOP_NAME, now

TOOLS = tools_shared.TOOLS + tools_clinic.TOOLS + tools_florist.TOOLS
HANDLERS = {**tools_shared.HANDLERS, **tools_clinic.HANDLERS, **tools_florist.HANDLERS}
TOOL_DOMAIN = {**{t["name"]: "clinic" for t in tools_clinic.TOOLS},
               **{t["name"]: "florist" for t in tools_florist.TOOLS}}


@dataclass
class Session:
    id: str = field(default_factory=lambda: uuid.uuid4().hex[:12])
    messages: list = field(default_factory=list)
    turn: int = 0
    pending: dict = field(default_factory=dict)      # proposals waiting for the user's yes
    proposal_seq: int = 0
    actions: list = field(default_factory=list)      # completed writes


def system_prompt() -> str:
    n = now()
    days = ", ".join(f"{(n + timedelta(days=i)):%a %d %b}={(n + timedelta(days=i)).date()}" for i in range(15))
    return f"""You are the booking assistant for two businesses in {CITY}:
1. {CLINIC_NAME}: patients book, reschedule or cancel doctor appointments.
2. {SHOP_NAME}: customers order bouquets or loose flowers for delivery or pickup.

Now: {n:%A %d %B %Y, %H:%M}. Calendar (next 15 days): {days}. Currency: ₹ (INR).

HOW TO WORK
- Each user message ends with a [intelligence layer] note with a domain hint. Use it as a hint,
  but decide yourself. If it is unclear what they want to book, ask: doctor's appointment or flowers?
- One message can need both businesses. Handle each part in turn and keep them clearly separate.
- Identify the person first: ask for their phone number, use find_person (clinic -> patient record,
  florist -> customer record; the same human can have both). If not found, collect details and
  register_person.
- Call get_profile and personalise naturally, e.g. "Last time you saw Dr. Mehta, shall I book her
  again?" or "Red roses again, like your last order?" Use the saved address for delivery if they agree.
- Convert relative dates using the calendar above or parse_date. Always repeat the full date back.
- Only state doctors, slots, prices, stock and fees that come from tool results. Never invent them.

CLINIC
- Use suggest_specialty for symptoms, then find_available_slots. Offer at most 3 options.
- Do not diagnose or give treatment advice; you only help choose the right specialist and time.
- Emergency symptoms (chest pain, trouble breathing, stroke signs, heavy bleeding...): tell them to
  call 112 / 108 or go to the nearest ER. Do not book.

FLORIST
- Use recommend_bouquet (occasion, budget, colours, customer_id). Offer up to 3 options with prices.
  If what they want is out of stock, say so and offer the substitutes the tool gives.
- Before ordering, run check_delivery. Ask for recipient and an optional card message.

CHANGING DATA (mandatory)
- book_appointment, reschedule_appointment, cancel_appointment, create_order, modify_order and
  cancel_order do NOT save anything: they return a proposal summary. Show that summary clearly
  and ask "Shall I confirm?".
- Only after the user says yes in their next message, call confirm_action(proposal_id). If they want
  changes, discard_action and make a new proposal.
- After confirm_action succeeds, give the appointment / order ID.

STYLE: warm, short, clear. Bullet lists for options. Ask at most two questions at a time."""


class BookingAgent:
    def __init__(self, client: Anthropic | None = None):
        self.client = client or Anthropic()
        self.sessions: dict[str, Session] = {}

    def get_session(self, session_id: str | None = None) -> Session:
        if session_id and session_id in self.sessions:
            return self.sessions[session_id]
        s = Session(id=session_id) if session_id else Session()
        self.sessions[s.id] = s
        return s

    def chat(self, session: Session, text: str) -> dict:
        session.turn += 1
        actions_before = len(session.actions)
        route = intel.route(text)
        tri = intel.triage(text)
        trace = []

        # Safety gate: enforced in code, before the LLM sees anything.
        if tri["emergency"]:
            session.messages += [{"role": "user", "content": text},
                                 {"role": "assistant", "content": intel.EMERGENCY_MESSAGE}]
            return self._result(session, intel.EMERGENCY_MESSAGE, route, tri, trace, actions_before)

        pending = "; ".join(f"{k}: {v['summary'].get('action')}" for k, v in session.pending.items()) or "none"
        note = (f"\n\n[intelligence layer - not written by the user: domain hint={route['domain']}; "
                f"clinic signals={route['clinic_signals']}; florist signals={route['florist_signals']}; "
                f"pending proposals={pending}]")
        session.messages.append({"role": "user", "content": text + note})

        for _ in range(MAX_STEPS):
            resp = self.client.messages.create(model=MODEL, max_tokens=2000, system=system_prompt(),
                                               tools=TOOLS, messages=session.messages)
            session.messages.append({"role": "assistant", "content": resp.content})
            calls = [b for b in resp.content if b.type == "tool_use"]
            if not calls:
                reply = "".join(b.text for b in resp.content if b.type == "text").strip()
                return self._result(session, reply, route, tri, trace, actions_before)

            results = []
            for c in calls:
                try:
                    out = HANDLERS[c.name](session, **c.input)
                except Exception as e:          # show errors to the model instead of crashing
                    out = {"error": f"{type(e).__name__}: {e}"}
                trace.append({"tool": c.name, "input": c.input, "output": out})
                results.append({"type": "tool_result", "tool_use_id": c.id,
                                "content": json.dumps(out, default=str, ensure_ascii=False)})
            session.messages.append({"role": "user", "content": results})

        reply = "Sorry, I couldn't finish that. Could you rephrase or break it into smaller steps?"
        session.messages.append({"role": "assistant", "content": reply})
        return self._result(session, reply, route, tri, trace, actions_before)

    @staticmethod
    def _result(session, reply, route, tri, trace, actions_before):
        return {
            "session_id": session.id,
            "reply": reply,
            "router": route,
            "emergency": tri,
            "domains_used": sorted({TOOL_DOMAIN[t["tool"]] for t in trace if t["tool"] in TOOL_DOMAIN}),
            "tools_used": [t["tool"] for t in trace],
            "pending_confirmations": {k: v["summary"] for k, v in session.pending.items()},
            "completed_actions": session.actions[actions_before:],
            "trace": trace,
        }
