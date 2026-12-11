"""A Domain is everything the generic agent needs to know about one kind of business.

The agent loop in agent.py is the same for every business. What changes is:
  * the system prompt (who the agent is and the rules it follows)
  * the tools Claude may call (JSON schemas sent to the API)
  * the Python functions that actually run when a tool is called
  * which tools change data and so need the user's "yes" first
"""

from dataclasses import dataclass, field
from typing import Any, Callable

ToolHandler = Callable[..., Any]


@dataclass
class Domain:
    name: str
    greeting: str
    system_prompt: str
    tools: list[dict]
    handlers: dict[str, ToolHandler]
    # Tools that create or cancel something. The agent asks the user on the
    # console before running them, whatever Claude says.
    needs_confirmation: set[str] = field(default_factory=set)
