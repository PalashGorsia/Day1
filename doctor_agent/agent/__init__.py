"""AI layer: builds a ready-to-use appointment agent."""

from datetime import datetime
from typing import Callable

from ..config import Settings
from ..container import Container
from .agent import AppointmentAgent
from .llm import GeminiChat, chat_config, create_client
from .prompt import SYSTEM_PROMPT
from .tools import ToolRegistry, build_tools


def build_agent(settings: Settings, app: Container,
                on_tool_call: Callable[[str, bool], None] | None = None,
                on_model_switch: Callable[[str, int], None] | None = None) -> AppointmentAgent:
    tools = build_tools(app)
    # The current date lets the model resolve "tomorrow" or "next Monday".
    now = app.clock().strftime("%A %d %B %Y, %H:%M")
    config = chat_config(f"{SYSTEM_PROMPT}\nCurrent date and time: {now}", tools.tools)
    chat = GeminiChat(create_client(settings), settings.models, config, on_model_switch)
    return AppointmentAgent(chat, tools, settings.max_tool_rounds, on_tool_call)


__all__ = ["AppointmentAgent", "GeminiChat", "ToolRegistry", "build_agent", "build_tools"]
