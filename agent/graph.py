"""LangGraph wiring: a router picks a specialist agent for each user turn.

    START -> router -> {booking | florist | general} -> END

Each specialist is a LangChain tool-calling agent (create_agent) over its own
tools. A checkpointer keeps the conversation per thread_id, so follow-ups like
"make it 3pm instead" reach the same specialist with full history.
"""

from datetime import date
from typing import Literal

from langchain.agents import create_agent
from langchain_core.language_models import BaseChatModel
from langchain_core.messages import AIMessage, HumanMessage
from langgraph.checkpoint.memory import InMemorySaver
from langgraph.graph import END, START, MessagesState, StateGraph
from pydantic import BaseModel, Field

from agent.domains import DOMAINS, Domain
from agent.llm import get_llm


class State(MessagesState):
    domain: str


def _transcript(messages, last_n: int = 8) -> str:
    """Plain-text view of recent turns for the router (no tool or thinking blocks)."""
    lines = []
    for m in messages[-last_n:]:
        if isinstance(m, (HumanMessage, AIMessage)) and m.text:
            role = "User" if isinstance(m, HumanMessage) else "Assistant"
            lines.append(f"{role}: {m.text}")
    return "\n".join(lines)


def make_router(llm: BaseChatModel, domains: dict[str, Domain]):
    names = tuple(domains)

    class Route(BaseModel):
        domain: Literal[names] = Field(description="Which specialist should handle the latest user message.")  # type: ignore[valid-type]

    menu = "\n".join(f"- {d.name}: {d.description}" for d in domains.values())
    classifier = llm.with_structured_output(Route, method="json_schema")

    def router(state: State) -> dict:
        prompt = (
            "Route the latest user message to one specialist. If it continues an "
            "ongoing task, keep the same specialist.\n\nSpecialists:\n"
            f"{menu}\n\nConversation:\n{_transcript(state['messages'])}"
        )
        return {"domain": classifier.invoke(prompt).domain}

    return router


def build_graph(llm: BaseChatModel | None = None, router_llm: BaseChatModel | None = None,
                domains: dict[str, Domain] = DOMAINS, checkpointer=None):
    llm = llm or get_llm()
    router_llm = router_llm or get_llm(effort="low")
    today = date.today().isoformat()

    g = StateGraph(State)
    g.add_node("router", make_router(router_llm, domains))
    for d in domains.values():
        g.add_node(d.name, create_agent(
            llm, d.tools, system_prompt=d.system_prompt.format(today=today), name=d.name,
        ))
        g.add_edge(d.name, END)
    g.add_edge(START, "router")
    g.add_conditional_edges("router", lambda s: s["domain"], list(domains))
    return g.compile(checkpointer=checkpointer or InMemorySaver())
