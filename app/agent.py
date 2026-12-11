"""Gemini-only Interactive Multi-Domain Booking Agent (Clinic & Florist)."""

from __future__ import annotations

import json
import os
import re
import uuid
from dataclasses import dataclass, field
from datetime import date
from typing import Any

import httpx

from app.database import BookingDatabase
from app.playbook_engine import load_all_playbooks, load_playbook, verify_booking_persisted
from app.tools import ToolRegistry

CLINIC_TOOLS = {
    "list_doctors",
    "get_available_slots",
    "list_appointments",
    "book_appointment",
    "cancel_appointment",
}

FLORIST_TOOLS = {
    "list_flowers",
    "check_inventory",
    "list_orders",
    "create_flower_order",
    "cancel_flower_order",
}


@dataclass
class SessionState:
    """Conversational state maintained across turns for an interactive user session."""

    session_id: str = field(default_factory=lambda: uuid.uuid4().hex[:10])
    runtime_env: str = "auto"  # "auto" | "clinic" | "florist"
    detected_intent: str | None = None  # None | "clinic" | "florist"
    slots: dict[str, Any] = field(default_factory=dict)
    awaiting_intent_clarification: bool = False
    validation_errors: list[dict[str, str]] = field(default_factory=list)
    retry_count: int = 0
    history: list[dict[str, str]] = field(default_factory=list)
    last_booking: dict[str, Any] | None = None
    last_trace: list[dict[str, Any]] = field(default_factory=list)


class InteractiveBookingAgent:
    """
    100% Gemini-powered interactive booking agent.

    - Understands user intent directly from natural conversation (Clinic, Florist, or Ambiguous)
    - Reads domain playbooks (playbooks/clinic.json, playbooks/florist.json)
    - Validates inputs against playbook rules and live SQLite data before committing
    - Loops interactively on missing information, slot conflicts, or insufficient stock
    """

    def __init__(self, db: BookingDatabase | None = None) -> None:
        self.db = db or BookingDatabase()
        self.tools = ToolRegistry(self.db)
        self.playbooks = load_all_playbooks()
        self.sessions: dict[str, SessionState] = {}

    def get_or_create_session(
        self, session_id: str | None = None, runtime_env: str = "auto"
    ) -> SessionState:
        if session_id and session_id in self.sessions:
            sess = self.sessions[session_id]
            if runtime_env in ("auto", "clinic", "florist") and runtime_env != sess.runtime_env:
                sess.runtime_env = runtime_env
                if runtime_env != "auto" and sess.detected_intent != runtime_env:
                    self._switch_domain(sess, runtime_env)
            return sess

        sess = SessionState(
            session_id=session_id or uuid.uuid4().hex[:10],
            runtime_env=runtime_env if runtime_env in ("auto", "clinic", "florist") else "auto",
        )
        if sess.runtime_env in ("clinic", "florist"):
            sess.detected_intent = sess.runtime_env
        self.sessions[sess.session_id] = sess
        return sess

    def reset_session(self, session_id: str, runtime_env: str = "auto") -> SessionState:
        self.sessions.pop(session_id, None)
        return self.get_or_create_session(session_id=session_id, runtime_env=runtime_env)

    @staticmethod
    def _switch_domain(sess: SessionState, new_domain: str | None) -> None:
        if sess.detected_intent != new_domain:
            if new_domain in ("clinic", "florist") and sess.detected_intent in ("clinic", "florist"):
                sess.slots = {}
                sess.validation_errors = []
                sess.retry_count = 0
                sess.last_booking = None
            sess.detected_intent = new_domain

    def chat(
        self,
        message: str,
        session_id: str | None = None,
        runtime_env: str = "auto",
    ) -> dict[str, Any]:
        """Process one interactive user turn using Gemini function calling."""
        api_key = os.getenv("GEMINI_API_KEY", "").strip()
        if not api_key:
            raise RuntimeError("GEMINI_API_KEY is not configured. Set it in 11_Dec/.env.")

        sess = self.get_or_create_session(session_id=session_id, runtime_env=runtime_env)
        trace: list[dict[str, Any]] = []
        cleaned = message.strip()
        sess.history.append({"role": "user", "content": cleaned})

        reply = self._run_gemini_loop(sess, api_key, trace)
        sess.history.append({"role": "assistant", "content": reply})
        sess.last_trace = trace
        return self._build_response(sess, reply, trace=trace)

    def _build_system_prompt(self, sess: SessionState) -> str:
        today_str = date.today().isoformat()
        if sess.runtime_env in ("clinic", "florist"):
            pb_section = json.dumps(load_playbook(sess.runtime_env), indent=2)
            env_note = (
                f"You are running strictly inside runtime_env='{sess.runtime_env}'. "
                f"Only handle {sess.runtime_env} requests. If the user asks about the other domain, "
                f"explain that only {sess.runtime_env} actions are available in this runtime."
            )
        else:
            pb_section = json.dumps(self.playbooks, indent=2)
            env_note = (
                "You are running in a unified interface supporting BOTH Clinic Appointments ('clinic') "
                "and Florist Flower Orders ('florist'). Understand the user's intent directly from their chat."
            )

        return (
            f"You are an interactive AI Booking Assistant.\n"
            f"Today's date is {today_str}.\n"
            f"Current detected intent: {sess.detected_intent or 'none yet'}\n"
            f"Current collected slots: {json.dumps(sess.slots)}\n"
            f"{env_note}\n\n"
            f"Playbooks:\n{pb_section}\n\n"
            "Instructions:\n"
            "1. Determine intent purely from the conversation:\n"
            "   - If the request is ambiguous (e.g. 'I want to book an order' or 'make a booking' without specifying medical/doctor/clinic vs flowers/bouquet/delivery), call `set_conversation_context(intent='ambiguous')` and ask a concise clarifying question.\n"
            "   - Whenever you identify or switch to 'clinic' or 'florist', call `set_conversation_context(intent=..., slots={...})` with all fields gathered so far.\n"
            "2. Use read tools (`list_doctors`, `get_available_slots`, `list_flowers`, `check_inventory`, `list_appointments`, `list_orders`) to fetch live backend data. Never invent doctors, time slots, flower names, prices, or stock.\n"
            "3. If required playbook slots are missing, ask friendly, concise follow-up questions to gather them.\n"
            "4. Before calling `book_appointment` or `create_flower_order`, call `validate_booking_inputs(domain=..., slots={...})` to check all playbook rules and live DB constraints.\n"
            "5. If validation returns errors (such as a booked slot conflict or insufficient flower stock), enter the retry loop: clearly explain the issue, show available alternatives from the tool output, and ask the user for an updated value.\n"
            "6. Only call `book_appointment` or `create_flower_order` when `validate_booking_inputs` returns `valid=true`."
        )

    def _exec_tool(
        self,
        sess: SessionState,
        name: str,
        args: dict[str, Any],
        trace: list[dict[str, Any]],
    ) -> dict[str, Any]:
        clean_args = {k: v for k, v in (args or {}).items() if v is not None}
        result = self.tools.execute(name, clean_args, runtime_env=sess.runtime_env)
        trace.append(
            {
                "step": "tool_call",
                "tool": name,
                "args": clean_args,
                "ok": result.get("ok", True),
                "summary": result.get("error") or f"count={result.get('count', result.get('total_open', 'ok'))}",
                "result": result,
            }
        )
        self._sync_session_from_tool(sess, name, clean_args, result, trace)
        return result

    def _sync_session_from_tool(
        self,
        sess: SessionState,
        tool_name: str,
        args: dict[str, Any],
        result: dict[str, Any],
        trace: list[dict[str, Any]],
    ) -> None:
        if tool_name == "set_conversation_context":
            intent = result.get("intent", "ambiguous")
            if intent == "ambiguous":
                sess.awaiting_intent_clarification = True
                self._switch_domain(sess, None)
            else:
                sess.awaiting_intent_clarification = False
                self._switch_domain(sess, intent)
                for k, v in (result.get("slots") or {}).items():
                    if v not in (None, ""):
                        sess.slots[k] = v
            return

        if tool_name in CLINIC_TOOLS:
            sess.awaiting_intent_clarification = False
            self._switch_domain(sess, "clinic")
        elif tool_name in FLORIST_TOOLS:
            sess.awaiting_intent_clarification = False
            self._switch_domain(sess, "florist")

        if tool_name == "validate_booking_inputs":
            domain = args.get("domain")
            if domain in ("clinic", "florist"):
                sess.awaiting_intent_clarification = False
                self._switch_domain(sess, domain)
            sess.slots = dict(result.get("normalized_slots") or sess.slots)
            errs = result.get("validation_errors") or []
            sess.validation_errors = errs
            if errs:
                sess.retry_count += 1
            return

        if tool_name == "check_inventory" and not result.get("ok"):
            sess.retry_count += 1
            sess.validation_errors = [
                {"field": "quantity", "message": str(result.get("error", "Insufficient stock"))}
            ]
            return

        if tool_name in ("book_appointment", "create_flower_order"):
            for k, v in args.items():
                if v not in (None, ""):
                    sess.slots[k] = v
            if result.get("ok"):
                record = result.get("appointment") or result.get("order")
                domain = "clinic" if tool_name == "book_appointment" else "florist"
                record_id = record["booking_id"] if domain == "clinic" else record["order_id"]
                verify = verify_booking_persisted(domain, record_id, self.db)
                trace.append(
                    {
                        "step": "post_action_verification",
                        "verified": verify["verified"],
                        "record_id": record_id,
                    }
                )
                sess.last_booking = record
                sess.validation_errors = []
                sess.retry_count = 0
            else:
                sess.retry_count += 1
                sess.validation_errors = [
                    {"field": tool_name, "message": str(result.get("error", "Booking failed"))}
                ]

    def _run_gemini_loop(
        self, sess: SessionState, api_key: str, trace: list[dict[str, Any]]
    ) -> str:
        configured = os.getenv("GEMINI_MODEL", "gemini-3.5-flash")
        candidate_models = list(
            dict.fromkeys(
                [
                    configured,
                    "gemini-3.5-flash",
                    "gemini-3.5-flash-lite",
                    "gemini-3.6-flash",
                    "gemini-3.1-flash-lite",
                    "gemini-flash-lite-latest",
                ]
            )
        )

        # In unified auto mode, expose all tools so Gemini can switch/route freely from chat
        tools = self.tools.get_tools(runtime_env=sess.runtime_env)
        contents = [
            {"role": "user" if h["role"] == "user" else "model", "parts": [{"text": h["content"]}]}
            for h in sess.history[-12:]
        ]
        payload_base: dict[str, Any] = {
            "systemInstruction": {"parts": [{"text": self._build_system_prompt(sess)}]},
            "tools": [{"functionDeclarations": [t.to_gemini_declaration() for t in tools]}],
        }

        active_model = candidate_models[0]
        with httpx.Client(timeout=30.0) as client:
            for _ in range(8):
                resp = None
                # Start from the most recently healthy model first
                ordered = [active_model] + [m for m in candidate_models if m != active_model]
                for model in ordered:
                    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
                    resp = client.post(
                        url,
                        headers={"x-goog-api-key": api_key},
                        json={**payload_base, "contents": contents},
                    )
                    if resp.status_code not in (404, 429, 503):
                        active_model = model
                        break
                assert resp is not None
                if resp.is_error:
                    if resp.status_code == 429:
                        raise RuntimeError(
                            "Gemini rate limit / quota exceeded (429) across available models. Please wait a few seconds and retry."
                        )
                    safe_msg = re.sub(r"(?:key=)[A-Za-z0-9._-]+", "key=***", resp.text)
                    raise RuntimeError(f"Gemini API error {resp.status_code}: {safe_msg[:300]}")

                data = resp.json()
                candidate = data["candidates"][0]
                parts = candidate["content"]["parts"]
                contents.append({"role": "model", "parts": parts})

                fn_calls = [p["functionCall"] for p in parts if "functionCall" in p]
                if not fn_calls:
                    text_parts = [
                        p.get("text", "")
                        for p in parts
                        if "text" in p and not p.get("thought")
                    ]
                    trace.append({"step": "llm_response", "model": active_model})
                    return "\n".join(text_parts).strip() or "How else can I assist you?"

                fn_responses = []
                for fc in fn_calls:
                    name = fc["name"]
                    args = fc.get("args", {})
                    result = self._exec_tool(sess, name, args, trace)
                    fn_responses.append(
                        {"functionResponse": {"name": name, "response": result}}
                    )
                contents.append({"role": "user", "parts": fn_responses})

        return "Reached maximum tool iterations. Please clarify your request."

    def _build_response(
        self,
        sess: SessionState,
        reply: str,
        trace: list[dict[str, Any]],
    ) -> dict[str, Any]:
        active_playbook = self.playbooks.get(sess.detected_intent) if sess.detected_intent else None
        return {
            "session_id": sess.session_id,
            "reply": reply,
            "runtime_env": sess.runtime_env,
            "detected_intent": sess.detected_intent,
            "awaiting_intent_clarification": sess.awaiting_intent_clarification,
            "provider_used": "gemini",
            "slots": sess.slots,
            "validation_errors": sess.validation_errors,
            "retry_count": sess.retry_count,
            "last_booking": sess.last_booking,
            "playbook": active_playbook,
            "trace": trace,
        }
