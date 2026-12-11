"""Booking agent facade: runs one conversational turn through the LangGraph workflow."""
from __future__ import annotations

import json
import logging
import sqlite3
import threading
from collections import defaultdict
from pathlib import Path
from typing import Optional

from langchain_core.messages import AIMessage, HumanMessage, ToolMessage
from langgraph.checkpoint.sqlite import SqliteSaver

from agents.llm import build_llm_runner, model_name
from config.business_profiles import load_profile
from config.settings import get_settings
from services import session_service
from services.availability_service import scheduling_api
from workflows.graph import build_graph

log = logging.getLogger(__name__)


def _summarize(name: str, result: dict) -> str:
    if not result.get("ok"):
        err = result.get("error") or {}
        return f"{err.get('code', 'ERROR')}: {err.get('message', '')}"[:240]
    d = result.get("data") or {}
    if name == "get_availability":
        counts = ", ".join(f"{p['provider_name']}: {len(p['slots'])}" for p in d.get("providers", []))
        extra = ""
        if "requested_time_available" in d:
            extra = f"; requested {d['requested_time']} {'free' if d['requested_time_available'] else 'TAKEN'}"
        retries = f"; {d['retries_used']} retr{'y' if d['retries_used'] == 1 else 'ies'}" if d.get("retries_used") else ""
        return f"{d.get('date')} slots — {counts}{extra}{retries}"
    if name == "get_customer_details":
        return f"found {d['customer']['name']} (id {d['customer']['id']})" if d.get("found") else "not found (new customer)"
    if name == "register_customer":
        return f"registered {d['customer']['name']} (id {d['customer']['id']})" if d.get("created") else "already registered"
    if name in ("book_appointment", "cancel_appointment", "get_booking_details"):
        b = d.get("booking", {})
        return f"{b.get('id')} · {b.get('status')} · {b.get('appointment_date')} {b.get('appointment_time')}"
    if name == "modify_appointment":
        b = d.get("booking", {})
        return f"{b.get('id')} moved to {b.get('appointment_date')} {b.get('appointment_time')}"
    if name == "request_user_confirmation":
        return f"{d.get('action')} validated — awaiting user confirmation"
    if name == "get_services":
        return ", ".join(s["name"] for s in d.get("services", []))
    if name == "get_doctors":
        return ", ".join(x["name"] for x in d.get("doctors", []))
    if name == "get_florist_services":
        return ", ".join(s["name"] for s in d.get("services", []))
    if name == "get_business_context":
        return f"{d.get('display_name')} · {d.get('current_local_datetime')}"
    return "ok"


class BookingAgent:
    def __init__(self) -> None:
        settings = get_settings()
        self.provider, runner = build_llm_runner()
        self.model = model_name(settings, self.provider)
        Path(settings.checkpoint_db_path).parent.mkdir(parents=True, exist_ok=True)
        self._ckpt_conn = sqlite3.connect(settings.checkpoint_db_path, check_same_thread=False)
        self.checkpointer = SqliteSaver(self._ckpt_conn)
        self.graph = build_graph(runner, self.checkpointer)
        self._locks: dict[str, threading.Lock] = defaultdict(threading.Lock)

    def welcome(self, business_type: Optional[str]) -> str:
        if business_type:
            p = load_profile(business_type)
            return (f"👋 Welcome to **{p['display_name']}**! I can book, reschedule, cancel or look up "
                    f"{p['tagline'].lower()}. Just tell me what you need — e.g. "
                    + ("_“Book a cardiologist tomorrow afternoon”_." if business_type == "clinic"
                       else "_“I need a florist for my wedding on Saturday morning”_."))
        return ("👋 Welcome! I'm your appointment assistant for **CareWell Family Clinic** (doctor consultations) and "
                "**Petal & Stem Floral Studio** (floral, wedding & event consultations).\n\nI can **book**, **reschedule**, "
                "**cancel** or **look up** an appointment — just tell me what you need, e.g. _“Book a cardiologist "
                "tomorrow afternoon”_ or _“I need a florist for my wedding on Saturday”_.")

    def chat(self, session_id: str, message: str, business_type: Optional[str] = None,
             simulate_api_failures: int = 0) -> dict:
        with self._locks[session_id]:
            if simulate_api_failures:
                scheduling_api.force_failures(session_id, simulate_api_failures)
            config = {"configurable": {"thread_id": session_id}}
            prior = self.graph.get_state(config).values.get("messages", [])
            start = len(prior)
            session_service.add_message(session_id, "user", message, {"business_type": business_type})

            inputs = {"messages": [HumanMessage(content=message)], "session_id": session_id}
            if business_type:
                inputs["requested_business"] = business_type
            final = self.graph.invoke(inputs, config)

            new_msgs = final["messages"][start:]
            trace, calls = [], {}
            for m in new_msgs:
                if isinstance(m, AIMessage):
                    for tc in m.tool_calls:
                        calls[tc["id"]] = tc
                elif isinstance(m, ToolMessage):
                    tc = calls.get(m.tool_call_id, {})
                    try:
                        result = json.loads(m.content if isinstance(m.content, str) else json.dumps(m.content))
                    except json.JSONDecodeError:
                        result = {"ok": False}
                    trace.append({"name": tc.get("name", m.name), "args": tc.get("args", {}), "ok": bool(result.get("ok")),
                                  "summary": _summarize(tc.get("name", m.name), result), "blocked": bool(result.get("blocked"))})
            reply = next((m.text for m in reversed(new_msgs) if isinstance(m, AIMessage) and m.text.strip()), "")
            if not reply:
                reply = "Sorry, I didn't catch that — could you rephrase?"

            business = final.get("business_type")
            pending = final.get("pending_action")
            last_booking = final.get("last_booking")
            session_service.add_message(session_id, "assistant", reply, {"tool_trace": trace, "business_type": business})
            session_service.update_session(session_id, business_type=business,
                                           last_booking_id=(last_booking or {}).get("id"))
            log.info("turn complete", extra={"session_id": session_id, "tools": [t["name"] for t in trace]})
            return {
                "session_id": session_id, "reply": reply, "business_type": business, "tool_trace": trace,
                "pending_action": {"action": pending["action"], "summary": pending["summary"]} if pending else None,
                "last_booking": last_booking, "llm_provider": self.provider,
            }

    def state(self, session_id: str) -> dict:
        values = self.graph.get_state({"configurable": {"thread_id": session_id}}).values
        pending = values.get("pending_action")
        return {"business_type": values.get("business_type"), "last_booking": values.get("last_booking"),
                "pending_action": {"action": pending["action"], "summary": pending["summary"]} if pending else None}
