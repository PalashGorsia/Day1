"""Runs the real graph and the real `anthropic` client against a fake HTTP server.

No API key or network is used: a mock transport answers each Messages API request
from a script and records what the SDK sent.
"""

import json
from datetime import date, timedelta

import anthropic
import httpx2 as httpx

from agent.graph import build_graph, last_reply

TOMORROW = (date.today() + timedelta(days=1)).isoformat()


def msg(content, stop_reason="end_turn"):
    return {
        "id": "msg_1", "type": "message", "role": "assistant", "model": "claude-opus-5-5",
        "content": content, "stop_reason": stop_reason, "stop_sequence": None,
        "usage": {"input_tokens": 1, "output_tokens": 1},
    }


def route(domain):
    return msg([{"type": "text", "text": json.dumps({"domain": domain})}])


def text(t):
    return msg([{"type": "text", "text": t}])


def fake_client(script):
    sent = []

    def handler(request: httpx.Request) -> httpx.Response:
        sent.append(json.loads(request.content))
        return httpx.Response(200, json=script.pop(0))

    client = anthropic.Anthropic(api_key="test", http_client=httpx.Client(transport=httpx.MockTransport(handler)))
    return client, sent


def test_booking_turn_runs_tool_and_answers():
    client, sent = fake_client([
        route("booking"),
        msg([
            {"type": "thinking", "thinking": "", "signature": "sig"},
            {"type": "tool_use", "id": "tu_1", "name": "book_appointment", "input": dict(
                customer_name="Asha", phone="999", service="haircut", date=TOMORROW, time="11:00")},
        ], stop_reason="tool_use"),
        text("Done, booked APT-0001."),
    ])
    graph = build_graph(client=client)
    out = graph.invoke({"messages": [{"role": "user", "content": "Book a haircut for Asha"}]},
                       {"configurable": {"thread_id": "t1"}})

    assert out["domain"] == "booking"
    assert last_reply(out) == "Done, booked APT-0001."

    router_req, first, second = sent
    assert router_req["output_config"]["format"]["type"] == "json_schema"
    assert router_req["output_config"]["effort"] == "low"
    assert first["fallbacks"] == "default" and first["model"] == "claude-opus-5-5"
    assert "book_appointment" in [t["name"] for t in first["tools"]]
    # second call replays the assistant turn unchanged, then one tool_result message
    assert second["messages"][1]["content"][0]["type"] == "thinking"
    result = second["messages"][2]["content"][0]
    assert result["tool_use_id"] == "tu_1" and "Booked APT-0001" in result["content"]
    assert result["is_error"] is False


def test_bad_tool_input_is_reported_as_error():
    client, sent = fake_client([
        route("florist"),
        msg([{"type": "tool_use", "id": "tu_1", "name": "get_order", "input": {}}], stop_reason="tool_use"),
        text("Which order id?"),
    ])
    build_graph(client=client).invoke({"messages": [{"role": "user", "content": "where is my flower order"}]},
                                      {"configurable": {"thread_id": "t2"}})
    assert sent[2]["messages"][-1]["content"][0]["is_error"] is True


def test_general_route_and_memory_across_turns():
    client, sent = fake_client([route("general"), text("Hello!"), route("florist"), text("Here is our catalog.")])
    graph = build_graph(client=client)
    cfg = {"configurable": {"thread_id": "t3"}}
    graph.invoke({"messages": [{"role": "user", "content": "hi"}]}, cfg)
    out = graph.invoke({"messages": [{"role": "user", "content": "what flowers do you sell?"}]}, cfg)
    assert out["domain"] == "florist"
    assert "tools" not in sent[1]  # general specialist has no tools
    assert "Assistant: Hello!" in sent[2]["messages"][0]["content"]  # router saw history
    assert len(sent[3]["messages"]) == 3  # florist got the whole conversation
