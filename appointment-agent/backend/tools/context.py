"""Per-invocation context passed to tools (never chosen by the LLM)."""
from __future__ import annotations

from contextvars import ContextVar
from dataclasses import dataclass
from typing import Optional


@dataclass
class ToolContext:
    session_id: Optional[str] = None
    business_type: Optional[str] = None


current_tool_context: ContextVar[ToolContext] = ContextVar("current_tool_context", default=ToolContext())
