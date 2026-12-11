"""LangGraph wiring, with every Claude call made through the official `anthropic` SDK.

    START -> router -> <specialist> <-> tools
                            |
                           END

- router: one structured-output call that picks a specialist for the latest message.
- <specialist>: a Claude call with that domain's system prompt and tools.
- tools: runs the tool calls Claude asked for and sends the results back to the
  same specialist, until Claude answers without calling a tool.

State holds the conversation as plain Anthropic message dicts, and a checkpointer
keeps it per thread_id, so follow-ups reach the right specialist with full history.
"""

import json
import operator
from datetime import date
from typing import Annotated, Literal, TypedDict

import anthropic
from langgraph.checkpoint.memory import InMemorySaver
from langgraph.graph import END, START, StateGraph
from pydantic import BaseModel, Field

from agent.claude import FALLBACK, MAX_TOKENS, MODEL, make_client
from agent.domains import DOMAINS, Domain

MAX_TOOL_ROUNDS = 10


class State(TypedDict, total=False):
    messages: Annotated[list[dict], operator.add]
    domain: str
    stop_reason: str
    tool_rounds: int


def text_of(message: dict) -> str:
    content = message["content"]
    if isinstance(content, str):
        return content
    return "".join(b.get("text", "") for b in content if b.get("type") == "text")


def last_reply(state: State) -> str:
    return text_of(state["messages"][-1])


def _transcript(messages: list[dict], last_n: int = 8) -> str:
    """Plain-text view of recent turns for the router (no tool or thinking blocks)."""
    lines = []
    for m in messages[-last_n:]:
        text = text_of(m)
        if text:
            lines.append(f"{'User' if m['role'] == 'user' else 'Assistant'}: {text}")
    return "\n".join(lines)


def make_router(client: anthropic.Anthropic, domains: dict[str, Domain]):
    names = tuple(domains)

    class Route(BaseModel):
        domain: Literal[names] = Field(description="Specialist for the latest user message.")  # type: ignore[valid-type]

    menu = "\n".join(f"- {d.name}: {d.description}" for d in domains.values())

    def router(state: State) -> dict:
        prompt = (
            "Route the latest user message to one specialist. If it continues an "
            "ongoing task, keep the same specialist.\n\nSpecialists:\n"
            f"{menu}\n\nConversation:\n{_transcript(state['messages'])}"
        )
        response = client.beta.messages.parse(
            model=MODEL,
            max_tokens=1024,
            output_config={"effort": "low"},
            output_format=Route,
            messages=[{"role": "user", "content": prompt}],
            **FALLBACK,
        )
        route = response.parsed_output
        domain = route.domain if route else "general"  # refusal or bad output: fall back
        return {"domain": domain, "tool_rounds": 0}

    return router


def make_specialist(client: anthropic.Anthropic, domain: Domain, today: str):
    system = domain.system_prompt.format(today=today)
    tools = [t.to_dict() for t in domain.tools]

    def specialist(state: State) -> dict:
        response = client.beta.messages.create(
            model=MODEL,
            max_tokens=MAX_TOKENS,
            system=system,
            output_config={"effort": "medium"},
            messages=state["messages"],
            **({"tools": tools} if tools else {}),
            # After too many tool rounds, make Claude answer with what it has.
            **({"tool_choice": {"type": "none"}} if tools and state.get("tool_rounds", 0) >= MAX_TOOL_ROUNDS else {}),
            **FALLBACK,
        )
        # Send content back unchanged on later turns (thinking blocks included).
        content = [b.to_dict() for b in response.content]
        if response.stop_reason == "refusal":
            content = [{"type": "text", "text": "Sorry, I can't help with that request."}]
        elif response.stop_reason == "max_tokens" and not any(b["type"] == "text" for b in content):
            content.append({"type": "text", "text": "(Reply was cut off. Please try a shorter request.)"})
        return {"messages": [{"role": "assistant", "content": content}], "stop_reason": response.stop_reason}

    return specialist


def make_tool_node(domains: dict[str, Domain]):
    def run_tools(state: State) -> dict:
        tools = {t.name: t for t in domains[state["domain"]].tools}
        results = []
        for block in state["messages"][-1]["content"]:
            if block["type"] != "tool_use":
                continue
            tool = tools.get(block["name"])
            try:
                if tool is None:
                    raise ValueError(f"Unknown tool {block['name']}")
                output, is_error = tool.call(block["input"]), False
            except Exception as e:  # tell Claude what went wrong so it can recover
                output, is_error = f"Error: {e}", True
            results.append({
                "type": "tool_result",
                "tool_use_id": block["id"],
                "content": output if isinstance(output, str) else json.dumps(output),
                "is_error": is_error,
            })
        # All results for one assistant turn go back in a single user message.
        return {"messages": [{"role": "user", "content": results}], "tool_rounds": state.get("tool_rounds", 0) + 1}

    return run_tools


def _after_specialist(state: State) -> str:
    if state.get("stop_reason") == "tool_use":
        return "tools"
    return END


def build_graph(client: anthropic.Anthropic | None = None, domains: dict[str, Domain] = DOMAINS, checkpointer=None):
    client = client or make_client()
    today = date.today().isoformat()

    g = StateGraph(State)
    g.add_node("router", make_router(client, domains))
    g.add_node("tools", make_tool_node(domains))
    for d in domains.values():
        g.add_node(d.name, make_specialist(client, d, today))
        g.add_conditional_edges(d.name, _after_specialist, ["tools", END])
    g.add_edge(START, "router")
    g.add_conditional_edges("router", lambda s: s["domain"], list(domains))
    g.add_conditional_edges("tools", lambda s: s["domain"], list(domains))
    return g.compile(checkpointer=checkpointer or InMemorySaver())
