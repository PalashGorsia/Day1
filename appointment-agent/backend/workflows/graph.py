"""LangGraph workflow.

    START -> ingest -> agent --(tool calls?)--> tools -> agent ... --(no tool calls / step limit)--> END

- ingest : starts a user turn (turn counter, business switch detection)
- agent  : LLM (Claude / other / mock) decides the next action: call tools or reply
- tools  : executes tool calls through validated services, enforcing the confirmation
           policy for write actions, and updates structured state (business, pending action,
           last booking)
State is checkpointed per session (thread_id = session_id) in SQLite, so context survives
across requests and server restarts.
"""
from __future__ import annotations

import json
import logging
from typing import Annotated, Any, Optional, TypedDict

from langchain_core.messages import AIMessage, BaseMessage, HumanMessage, ToolMessage
from langgraph.graph import END, START, StateGraph
from langgraph.graph.message import add_messages

from agents.llm import LLMRunner
from agents.prompts import build_system_prompt
from config.settings import get_settings
from tools.booking_tools import COMMIT_TOOLS, TOOLS_BY_NAME
from tools.context import ToolContext, current_tool_context
from workflows.policies import check_commit_allowed

log = logging.getLogger(__name__)


class AgentState(TypedDict, total=False):
    messages: Annotated[list[BaseMessage], add_messages]
    session_id: str
    business_type: Optional[str]
    requested_business: Optional[str]     # business chosen in the UI for this turn
    switched_from: Optional[str]
    turn: int
    steps: int
    pending_action: Optional[dict]
    last_booking: Optional[dict]


def last_human_text(messages: list[BaseMessage]) -> str:
    for m in reversed(messages):
        if isinstance(m, HumanMessage):
            return m.text if hasattr(m, "text") else str(m.content)
    return ""


def build_graph(llm: LLMRunner, checkpointer=None):
    settings = get_settings()

    def ingest(state: AgentState) -> dict:
        turn = state.get("turn", 0) + 1
        update: dict[str, Any] = {"turn": turn, "steps": 0, "switched_from": None}
        pending = state.get("pending_action")
        if pending and pending.get("turn", turn) < turn - 1:
            # A confirmation must be given in the very next message; stale summaries expire.
            update["pending_action"] = None
        requested = state.get("requested_business")
        current = state.get("business_type")
        if requested and requested != current:
            update["business_type"] = requested
            update["switched_from"] = current
        return update

    def agent(state: AgentState) -> dict:
        prompt = build_system_prompt(state.get("business_type"), state.get("pending_action"),
                                     state.get("switched_from"), settings.app_timezone)
        response = llm(state["messages"], prompt, dict(state))
        log.info("agent step", extra={"session_id": state.get("session_id"), "step": state.get("steps", 0),
                                      "tool_calls": [tc["name"] for tc in response.tool_calls]})
        return {"messages": [response], "steps": state.get("steps", 0) + 1}

    def tools(state: AgentState) -> dict:
        last: AIMessage = state["messages"][-1]
        turn = state.get("turn", 1)
        user_text = last_human_text(state["messages"])
        business = state.get("business_type")
        pending = state.get("pending_action")
        last_booking = state.get("last_booking")
        out: list[ToolMessage] = []
        token = current_tool_context.set(ToolContext(session_id=state.get("session_id"), business_type=business))
        try:
            for call in last.tool_calls:
                name, args = call["name"], call.get("args", {}) or {}
                tool = TOOLS_BY_NAME.get(name)
                if tool is None:
                    result = {"ok": False, "error": {"code": "UNKNOWN_TOOL", "message": f"No tool named {name}"}}
                elif name in COMMIT_TOOLS and (reason := check_commit_allowed(COMMIT_TOOLS[name], args, pending, turn, user_text)):
                    result = {"ok": False, "blocked": True, "error": {"code": reason.split(":")[0], "message": reason}}
                    log.warning("commit blocked by policy", extra={"tool": name, "reason": reason})
                else:
                    try:
                        result = tool.invoke(args)
                    except Exception as exc:  # schema validation or unexpected errors -> feed back to the LLM
                        log.exception("tool failed", extra={"tool": name})
                        result = {"ok": False, "error": {"code": "TOOL_ERROR", "message": str(exc)[:500]}}

                # --- structured state updates driven by tool outcomes
                if result.get("ok"):
                    if name in ("get_business_context", "get_services") and args.get("business_type"):
                        business = args["business_type"]
                    elif name == "request_user_confirmation":
                        pending = {"action": args.get("action"), "args": args,
                                   "summary": result["data"]["summary"], "turn": turn}
                    elif name in COMMIT_TOOLS:
                        pending = None
                        booking = result["data"].get("booking")
                        if booking:
                            last_booking = {k: booking.get(k) for k in (
                                "id", "business_id", "service_name", "provider_name", "customer_name",
                                "appointment_date", "appointment_time", "date_display", "time_display",
                                "status", "timezone")}
                            business = booking.get("business_id") or business
                log.info("tool executed", extra={"session_id": state.get("session_id"), "tool": name,
                                                 "ok": result.get("ok"), "error": (result.get("error") or {}).get("code")})
                out.append(ToolMessage(content=json.dumps(result, default=str), tool_call_id=call["id"], name=name))
        finally:
            current_tool_context.reset(token)
        return {"messages": out, "business_type": business, "pending_action": pending, "last_booking": last_booking}

    def route_after_agent(state: AgentState) -> str:
        last = state["messages"][-1]
        if isinstance(last, AIMessage) and last.tool_calls:
            if state.get("steps", 0) >= settings.agent_max_steps:
                log.warning("step limit reached", extra={"session_id": state.get("session_id")})
                return "limit"
            return "tools"
        return END

    def step_limit(state: AgentState) -> dict:
        # Close dangling tool calls so the message history stays valid, then reply.
        last: AIMessage = state["messages"][-1]
        msgs: list[BaseMessage] = [ToolMessage(content=json.dumps({"ok": False, "error": {"code": "STEP_LIMIT"}}),
                                               tool_call_id=c["id"], name=c["name"]) for c in last.tool_calls]
        msgs.append(AIMessage(content="I'm taking longer than expected to work this out. Could you rephrase or tell me "
                                      "which part you'd like to do first (book, reschedule, cancel or check a booking)?"))
        return {"messages": msgs}

    g = StateGraph(AgentState)
    g.add_node("ingest", ingest)
    g.add_node("agent", agent)
    g.add_node("tools", tools)
    g.add_node("limit", step_limit)
    g.add_edge(START, "ingest")
    g.add_edge("ingest", "agent")
    g.add_conditional_edges("agent", route_after_agent, {"tools": "tools", "limit": "limit", END: END})
    g.add_edge("tools", "agent")
    g.add_edge("limit", END)
    return g.compile(checkpointer=checkpointer)
