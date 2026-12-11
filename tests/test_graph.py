"""Runs the real graph offline with scripted stand-in models (no API calls)."""

from datetime import date, timedelta

from langchain_core.language_models.fake_chat_models import GenericFakeChatModel
from langchain_core.messages import AIMessage
from langchain_core.runnables import RunnableLambda

from agent.graph import build_graph

TOMORROW = (date.today() + timedelta(days=1)).isoformat()


class ScriptedLLM(GenericFakeChatModel):
    def bind_tools(self, tools, **kwargs):
        return self


class KeywordRouter(GenericFakeChatModel):
    def with_structured_output(self, schema, **kwargs):
        def route(prompt: str):
            last = prompt.rsplit("User:", 1)[-1].lower()
            domain = "florist" if "flower" in last or "rose" in last else "booking" if "appointment" in last else "general"
            return schema(domain=domain)
        return RunnableLambda(route)


def test_routes_to_booking_and_calls_tool():
    llm = ScriptedLLM(messages=iter([
        AIMessage(content="", tool_calls=[{"name": "book_appointment", "id": "t1", "args": dict(
            customer_name="Asha", phone="999", service="haircut", date=TOMORROW, time="11:00")}]),
        AIMessage(content="Done, booked APT-0001."),
    ]))
    graph = build_graph(llm=llm, router_llm=KeywordRouter(messages=iter([])))
    cfg = {"configurable": {"thread_id": "t"}}
    out = graph.invoke({"messages": [("user", f"Book a haircut appointment for Asha, 999, {TOMORROW} 11:00")]}, cfg)
    assert out["domain"] == "booking"
    assert any("Booked APT-0001" in str(m.content) for m in out["messages"])
    assert out["messages"][-1].text == "Done, booked APT-0001."


def test_routes_to_florist_and_general():
    llm = ScriptedLLM(messages=iter([AIMessage(content="Here is our catalog."), AIMessage(content="Hello!")]))
    graph = build_graph(llm=llm, router_llm=KeywordRouter(messages=iter([])))
    cfg = {"configurable": {"thread_id": "t2"}}
    assert graph.invoke({"messages": [("user", "What flowers do you have?")]}, cfg)["domain"] == "florist"
    out = graph.invoke({"messages": [("user", "hi there")]}, cfg)
    assert out["domain"] == "general"
    assert len(out["messages"]) == 4  # history kept across turns
