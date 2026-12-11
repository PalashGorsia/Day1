"""The agent loop: send the message, run the tools the model asks for, repeat until it answers."""

from typing import Callable, Protocol

from .llm import tool_result_part
from .tools import ToolRegistry

GIVE_UP_REPLY = "Sorry, I couldn't finish that request. Could you try rephrasing it?"


class Chat(Protocol):
    def send_message(self, message): ...


class AppointmentAgent:
    def __init__(self, chat: Chat, tools: ToolRegistry, max_tool_rounds: int = 10,
                 on_tool_call: Callable[[str, bool], None] | None = None):
        self.chat = chat
        self.tools = tools
        self.max_tool_rounds = max_tool_rounds  # safety stop if the model keeps calling tools
        self.on_tool_call = on_tool_call

    def reply(self, text: str) -> str:
        response = self.chat.send_message(text)
        for _ in range(self.max_tool_rounds):
            calls = response.function_calls
            if not calls:
                return response.text or "(no reply)"
            results = []
            for call in calls:
                result = self.tools.run(call.name, dict(call.args or {}))
                if self.on_tool_call:
                    self.on_tool_call(call.name, result.is_error)
                results.append(tool_result_part(call.name, call.id, result.payload))
            # All results from one round go back together in a single message.
            response = self.chat.send_message(results)
        return GIVE_UP_REPLY
