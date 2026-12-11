"""MCP Host: the "body" of the agent.

Spawns one or more MCP servers (over stdio), discovers their tools, exposes
them to the LLM in Claude's tool format, and routes tool calls back to the
server that owns each tool.
"""

from __future__ import annotations

import json
import os
import sys
from contextlib import AsyncExitStack
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Awaitable, Callable

from mcp import ClientSession
from mcp.client.stdio import StdioServerParameters, stdio_client

# Called before a tool runs; return False to block the call (human-in-the-loop).
ApprovalFn = Callable[[str, dict[str, Any]], Awaitable[bool]]


@dataclass
class ServerConfig:
    name: str
    command: str
    args: list[str] = field(default_factory=list)
    env: dict[str, str] = field(default_factory=dict)


def load_server_configs(path: str | Path) -> list[ServerConfig]:
    """Read a Claude-Desktop-style config: {"mcpServers": {name: {command, args, env}}}."""
    path = Path(path)
    raw = json.loads(path.read_text())
    configs = []
    for name, spec in raw["mcpServers"].items():
        command = spec["command"]
        if command == "python":  # run servers with the same interpreter as the host
            command = sys.executable
        args = [str((path.parent / a).resolve()) if a.endswith(".py") else a
                for a in spec.get("args", [])]
        configs.append(ServerConfig(name, command, args, spec.get("env", {})))
    return configs


class MCPHost:
    def __init__(self, servers: list[ServerConfig], approval: ApprovalFn | None = None,
                 approval_required: set[str] | None = None, log_dir: str | Path = "logs"):
        self._servers = servers
        self._log_dir = Path(log_dir)
        self._stack = AsyncExitStack()
        self._sessions: dict[str, ClientSession] = {}
        self._tool_owner: dict[str, str] = {}
        self._tools: list[dict[str, Any]] = []
        self._approval = approval
        self._approval_required = approval_required or set()

    async def __aenter__(self) -> "MCPHost":
        self._log_dir.mkdir(parents=True, exist_ok=True)
        for cfg in self._servers:
            # Server stderr (its logs) goes to a file so it doesn't clutter the chat.
            errlog = self._stack.enter_context(open(self._log_dir / f"{cfg.name}.log", "a"))
            params = StdioServerParameters(
                command=cfg.command, args=cfg.args, env={**os.environ, **cfg.env})
            read, write = await self._stack.enter_async_context(stdio_client(params, errlog=errlog))
            session = await self._stack.enter_async_context(ClientSession(read, write))
            await session.initialize()
            self._sessions[cfg.name] = session

            for tool in (await session.list_tools()).tools:
                if tool.name in self._tool_owner:
                    raise ValueError(f"Duplicate tool name '{tool.name}' across MCP servers")
                self._tool_owner[tool.name] = cfg.name
                self._tools.append({
                    "name": tool.name,
                    "description": tool.description or "",
                    "input_schema": tool.input_schema,
                })
        return self

    async def __aexit__(self, *exc) -> None:
        await self._stack.aclose()

    @property
    def tools(self) -> list[dict[str, Any]]:
        """Tool definitions in Claude Messages API format."""
        return self._tools

    async def call_tool(self, name: str, arguments: dict[str, Any]) -> tuple[str, bool]:
        """Run a tool on its MCP server. Returns (text_result, is_error)."""
        server = self._tool_owner.get(name)
        if server is None:
            return f"Unknown tool: {name}", True

        if name in self._approval_required and self._approval is not None:
            if not await self._approval(name, arguments):
                return "The user declined this action. Ask them what they would like to change.", True

        try:
            result = await self._sessions[server].call_tool(name, arguments)
        except Exception as e:  # transport / server errors go back to the model as tool errors
            return f"Tool '{name}' failed: {e}", True

        is_error = bool(getattr(result, "is_error", False))
        structured = getattr(result, "structured_content", None)
        if structured is not None and not is_error:
            # One JSON document; servers wrap non-object returns as {"result": ...}.
            if set(structured) == {"result"}:
                structured = structured["result"]
            return json.dumps(structured, ensure_ascii=False), False
        text = "\n".join(c.text for c in (result.content or []) if getattr(c, "type", "") == "text")
        return text or "(no output)", is_error
