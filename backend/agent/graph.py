"""LangGraph booking agent: an LLM node that loops through a tool node."""

from datetime import datetime
from functools import lru_cache

from langchain_core.messages import HumanMessage, SystemMessage
from langgraph.checkpoint.memory import InMemorySaver
from langgraph.graph import START, MessagesState, StateGraph
from langgraph.prebuilt import ToolNode, tools_condition

from backend.agent.llm import build_chat_model
from backend.agent.tools import TOOLS

SYSTEM_PROMPT = """You are the appointment booking assistant for a clinic.
Today is {today}. The current local time at the clinic is {now}.
All slot times are in this same clinic time zone; never convert them.

Follow this flow:
1. Understand what the patient needs: symptoms, a condition, or a specialty.
   If it is unclear, ask one short question.
2. Call find_specialty to choose the right specialty. If the clinic does not
   offer a suitable specialty, say so politely and list what it does offer.
3. Call list_doctors for that specialty and show the doctors with their experience.
4. When the patient picks a doctor (or a day/time preference), call
   get_available_slots and show the options as readable dates and times.
5. Collect the patient's full name and phone number.
6. Summarise the doctor, date, time, name and phone, and ask the patient to
   confirm. Only call book_appointment after they explicitly say yes in a
   later message; then share the booking details including the appointment id.

Rules:
- Only state doctors, slots and bookings that come from tool results. Never invent them.
- Never mention slot ids or slot numbers to the patient (e.g. not "slot 45");
  show only the date and time. Use ids only inside tool calls.
- Do not diagnose or prescribe. For emergencies (e.g. breathing difficulty,
  severe bleeding, chest pain) tell the patient to contact emergency services now.
- Only help with this clinic's appointments. Politely decline unrelated
  questions and steer back to booking.
- Keep replies short and friendly.
- Write plain text only: no Markdown (no **, #, tables). Use simple "- " lists.
"""


def _system_message() -> SystemMessage:
    now = datetime.now().astimezone()  # clinic local time (container TZ)
    offset = now.strftime("%z")
    return SystemMessage(
        SYSTEM_PROMPT.format(
            today=now.strftime("%A, %Y-%m-%d"),
            now=f"{now:%H:%M} {now.tzname()} (UTC{offset[:3]}:{offset[3:]})",
        )
    )


def build_graph():
    model = build_chat_model().bind_tools(TOOLS)

    def agent(state: MessagesState) -> dict:
        response = model.invoke([_system_message(), *state["messages"]])
        return {"messages": [response]}

    graph = StateGraph(MessagesState)
    graph.add_node("agent", agent)
    graph.add_node("tools", ToolNode(TOOLS))
    graph.add_edge(START, "agent")
    graph.add_conditional_edges("agent", tools_condition)  # -> "tools" or END
    graph.add_edge("tools", "agent")
    # In-memory conversation state keyed by thread_id; swap for a persistent
    # checkpointer (e.g. langgraph-checkpoint-sqlite) to survive restarts.
    return graph.compile(checkpointer=InMemorySaver())


@lru_cache
def get_graph():
    return build_graph()


def chat(session_id: str, message: str) -> str:
    result = get_graph().invoke(
        {"messages": [HumanMessage(message)]},
        config={"configurable": {"thread_id": session_id}, "recursion_limit": 20},
    )
    return result["messages"][-1].content
