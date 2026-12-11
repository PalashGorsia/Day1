"""Agent loop and model fallback, with a fake Gemini (no API key needed)."""

from types import SimpleNamespace

from google.genai import errors

from doctor_agent.agent import AppointmentAgent, GeminiChat, build_tools
from tests.conftest import EMAIL


class ScriptedChat:
    """Returns the given responses in order and records what was sent."""

    def __init__(self, *responses):
        self.responses = list(responses)
        self.sent = []

    def send_message(self, message):
        self.sent.append(message)
        return self.responses.pop(0)


def tool_call(name, call_id="call-1", **args):
    return SimpleNamespace(function_calls=[SimpleNamespace(id=call_id, name=name, args=args)], text=None)


def text(reply):
    return SimpleNamespace(function_calls=None, text=reply)


def test_tool_call_runs_and_result_goes_back(app):
    chat = ScriptedChat(
        tool_call("book_appointment", doctor_id=1, start_at="2026-12-14T09:00",
                  patient_name="Ravi Kumar", patient_email=EMAIL),
        text("Booked!"),
    )
    seen = []
    agent = AppointmentAgent(chat, build_tools(app), on_tool_call=lambda name, err: seen.append((name, err)))

    assert agent.reply("book me") == "Booked!"
    part = chat.sent[1][0]
    assert part.function_response.name == "book_appointment"
    assert part.function_response.id == "call-1"
    assert part.function_response.response["result"]["status"] == "booked"
    assert seen == [("book_appointment", False)]


def test_stops_after_max_tool_rounds(app):
    chat = ScriptedChat(*[tool_call("list_specializations") for _ in range(5)])
    agent = AppointmentAgent(chat, build_tools(app), max_tool_rounds=3)
    assert "couldn't finish" in agent.reply("loop forever")


def test_switches_to_fallback_model_on_503():
    class BusyChat:
        def send_message(self, message):
            raise errors.APIError(503, {"error": {"message": "high demand", "status": "UNAVAILABLE"}})

        def get_history(self):
            return ["earlier turn"]

    class OkChat:
        def __init__(self, history):
            self.history = history

        def send_message(self, message):
            return f"ok, history={self.history}"

    class FakeClient:
        def __init__(self):
            self.chats = self
            self.created = []

        def create(self, model, config, history=None):
            self.created.append(model)
            return BusyChat() if model == "busy-model" else OkChat(history)

    client, switches = FakeClient(), []
    chat = GeminiChat(client, ["busy-model", "backup-model"], config=None,
                      on_model_switch=lambda model, code: switches.append((model, code)))

    assert chat.send_message("Hi") == "ok, history=['earlier turn']"
    assert client.created == ["busy-model", "backup-model"]
    assert switches == [("backup-model", 503)]
