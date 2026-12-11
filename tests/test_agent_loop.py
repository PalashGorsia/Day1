"""The generic agent loop (TC-AG-xx), driven by a scripted fake Claude.

A small test Domain is used so these tests depend only on agent.py.
"""

import json

import pytest

from agent import MAX_TOOL_ROUNDS, MODEL, BookingAgent
from domain import Domain
from tests.conftest import reply, text, thinking, tool_use

calls = []


def lookup(code: str) -> dict:
    calls.append(("lookup", code))
    if code == "bad":
        raise ValueError("No such code")
    return {"code": code, "found": True}


def book(code: str) -> dict:
    calls.append(("book", code))
    return {"booked": code}


TEST_DOMAIN = Domain(
    name="Test",
    greeting="hi",
    system_prompt="You are a test agent.",
    tools=[{"name": "lookup", "input_schema": {}}, {"name": "book", "input_schema": {}}],
    handlers={"lookup": lookup, "book": book},
    needs_confirmation={"book"},
)


@pytest.fixture(autouse=True)
def _reset_calls():
    calls.clear()


def make_agent(fake_claude, *responses):
    fake = fake_claude(responses)
    return BookingAgent(TEST_DOMAIN), fake


def tool_results(agent, index):
    """The tool_result blocks in the history message at `index`."""
    return agent.messages[index]["content"]


# ---------- plain replies ----------

def test_tc_ag_01_text_reply_is_returned_without_thinking(fake_claude):
    agent, fake = make_agent(fake_claude, reply("end_turn", thinking(), text("Hello"), text("there")))
    assert agent.chat("hi") == "Hello\nthere"
    assert [m["role"] for m in agent.messages] == ["user", "assistant"]


def test_tc_ag_02_full_response_content_is_kept_unchanged(fake_claude):
    response = reply("end_turn", thinking(), text("ok"))
    agent, fake = make_agent(fake_claude, response)
    agent.chat("hi")
    assert agent.messages[1]["content"] is response.content  # thinking block kept, not rebuilt


def test_tc_ag_03_history_is_resent_on_every_call(fake_claude):
    agent, fake = make_agent(fake_claude, reply("end_turn", text("one")), reply("end_turn", text("two")))
    agent.chat("first")
    agent.chat("second")
    second_request = fake.requests[1]["messages"]
    assert [m["role"] for m in second_request] == ["user", "assistant", "user"]
    assert second_request[0]["content"] == "first" and second_request[2]["content"] == "second"


# ---------- tool use ----------

def test_tc_ag_04_tool_is_run_and_result_sent_back(fake_claude):
    agent, fake = make_agent(
        fake_claude,
        reply("tool_use", tool_use("lookup", {"code": "A1"}, id="tu_1")),
        reply("end_turn", text("Found it")),
    )
    assert agent.chat("find A1") == "Found it"
    assert calls == [("lookup", "A1")]
    [result] = tool_results(agent, 2)
    assert result["tool_use_id"] == "tu_1"
    assert result["is_error"] is False
    assert json.loads(result["content"]) == {"code": "A1", "found": True}
    assert len(fake.requests) == 2


def test_tc_ag_05_parallel_tool_calls_return_in_one_message(fake_claude):
    agent, _ = make_agent(
        fake_claude,
        reply("tool_use", text("Checking both"), tool_use("lookup", {"code": "A"}, id="t1"),
              tool_use("lookup", {"code": "B"}, id="t2")),
        reply("end_turn", text("done")),
    )
    agent.chat("check A and B")
    assert [m["role"] for m in agent.messages] == ["user", "assistant", "user", "assistant"]
    assert [r["tool_use_id"] for r in tool_results(agent, 2)] == ["t1", "t2"]


def test_tc_ag_06_handler_error_goes_back_as_is_error(fake_claude):
    agent, _ = make_agent(
        fake_claude,
        reply("tool_use", tool_use("lookup", {"code": "bad"})),
        reply("end_turn", text("Sorry, not found")),
    )
    agent.chat("find bad")
    [result] = tool_results(agent, 2)
    assert result["is_error"] is True
    assert json.loads(result["content"]) == {"error": "No such code"}


def test_tc_ag_07_unknown_tool_goes_back_as_is_error(fake_claude):
    agent, _ = make_agent(
        fake_claude,
        reply("tool_use", tool_use("delete_everything", {})),
        reply("end_turn", text("ok")),
    )
    agent.chat("x")
    [result] = tool_results(agent, 2)
    assert result["is_error"] is True and "Unknown tool" in result["content"]


def test_tc_ag_08_wrong_arguments_go_back_as_is_error(fake_claude):
    agent, _ = make_agent(
        fake_claude,
        reply("tool_use", tool_use("lookup", {"wrong": "x"})),
        reply("end_turn", text("ok")),
    )
    agent.chat("x")
    assert tool_results(agent, 2)[0]["is_error"] is True


# ---------- confirmation ----------

@pytest.mark.parametrize("answer", ["y", "yes", " Y ", "YES"])
def test_tc_ag_09_confirmed_write_tool_runs(fake_claude, answers, answer):
    answers(answer)
    agent, _ = make_agent(
        fake_claude,
        reply("tool_use", tool_use("book", {"code": "Z9"})),
        reply("end_turn", text("Booked")),
    )
    assert agent.chat("book Z9") == "Booked"
    assert calls == [("book", "Z9")]


@pytest.mark.parametrize("answer", ["n", "no", "", "maybe", "yep"])
def test_tc_ag_10_anything_but_yes_declines_and_skips_the_tool(fake_claude, answers, answer):
    answers(answer)
    agent, _ = make_agent(
        fake_claude,
        reply("tool_use", tool_use("book", {"code": "Z9"})),
        reply("end_turn", text("No problem")),
    )
    agent.chat("book Z9")
    assert calls == []
    [result] = tool_results(agent, 2)
    assert result["is_error"] is False
    assert json.loads(result["content"])["declined"] is True


def test_tc_ag_11_read_only_tools_never_ask_for_confirmation(fake_claude, answers):
    state = answers()  # empty queue: any input() call fails the test
    agent, _ = make_agent(
        fake_claude,
        reply("tool_use", tool_use("lookup", {"code": "A"})),
        reply("end_turn", text("ok")),
    )
    agent.chat("x")
    assert state.prompts == []


def test_tc_ag_12_confirmation_shows_every_argument(fake_claude, answers, capsys):
    answers("y")
    agent, _ = make_agent(
        fake_claude,
        reply("tool_use", tool_use("book", {"code": "Z9"})),
        reply("end_turn", text("ok")),
    )
    agent.chat("x")
    out = capsys.readouterr().out
    assert "Please confirm: book" in out and "code: Z9" in out


# ---------- stop reasons and limits ----------

def test_tc_ag_13_refusal_gives_a_polite_message(fake_claude):
    agent, _ = make_agent(fake_claude, reply("refusal"))
    assert agent.chat("x") == "Sorry, I can't help with that request."


def test_tc_ag_14_max_tokens_marks_the_reply_as_cut_off(fake_claude):
    agent, _ = make_agent(fake_claude, reply("max_tokens", text("Partial")))
    assert agent.chat("x") == "Partial\n[reply was cut off]"


def test_tc_ag_15_endless_tool_use_stops_after_the_limit(fake_claude):
    responses = [reply("tool_use", tool_use("lookup", {"code": "A"}, id=f"t{i}")) for i in range(MAX_TOOL_ROUNDS)]
    agent, fake = make_agent(fake_claude, *responses)
    assert "too many steps" in agent.chat("loop")
    assert len(fake.requests) == MAX_TOOL_ROUNDS


# ---------- request contract ----------

def test_tc_ag_16_request_uses_expected_model_and_settings(fake_claude):
    agent, fake = make_agent(fake_claude, reply("end_turn", text("ok")))
    agent.chat("hi")
    req = fake.requests[0]
    assert req["model"] == MODEL == "claude-opus-5-5"
    assert req["max_tokens"] == 16000
    assert req["system"] == TEST_DOMAIN.system_prompt
    assert req["tools"] is TEST_DOMAIN.tools
    assert req["output_config"] == {"effort": "medium"}
    assert req["betas"] == ["server-side-fallback-2026-07-01"] and req["fallbacks"] == "default"
    # Rejected by this model with HTTP 400, so they must never be sent:
    assert "tool_choice" not in req
    assert "thinking" not in req
    assert "temperature" not in req
