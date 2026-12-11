"""Agent = intelligence (Claude) + tools (from the MCP host).

Keeps the conversation across turns, so when the model asks the user for
missing details, the user's answer continues the same task.
"""

from __future__ import annotations

from typing import Any, Callable

import anthropic

from .mcp_host import MCPHost

MODEL = "claude-opus-5-5"
MAX_TOOL_ROUNDS = 15

ToolLogFn = Callable[[str, dict[str, Any], str, bool], None]


class Agent:
    def __init__(self, host: MCPHost, system_prompt: str, model: str = MODEL,
                 on_tool_call: ToolLogFn | None = None):
        self.client = anthropic.AsyncAnthropic()
        self.host = host
        self.system_prompt = system_prompt
        self.model = model
        self.label = "Claude"
        self.on_tool_call = on_tool_call
        self.messages: list[dict[str, Any]] = []

    async def chat(self, user_text: str) -> str:
        """Send one user message; run tools until Claude replies to the user."""
        self.messages.append({"role": "user", "content": user_text})

        for _ in range(MAX_TOOL_ROUNDS):
            response = await self.client.beta.messages.create(
                model=self.model,
                max_tokens=16000,
                system=self.system_prompt,
                tools=self.host.tools,
                messages=self.messages,
                thinking={"type": "adaptive"},
                output_config={"effort": "medium"},
                # If a safety classifier declines, the API retries on a fallback model.
                betas=["server-side-fallback-2026-07-01"],
                fallbacks="default",
            )
            # Append the full content (thinking + tool_use blocks), not just the text.
            self.messages.append({"role": "assistant", "content": response.content})

            if response.stop_reason == "refusal":
                return "Sorry, I can't help with that request."
            if response.stop_reason == "max_tokens":
                return _text_of(response) + "\n[response cut off]"
            if response.stop_reason == "pause_turn":
                continue
            if response.stop_reason != "tool_use":
                return _text_of(response)

            # Run every tool call, then return all results in one user message.
            results = []
            for block in response.content:
                if block.type != "tool_use":
                    continue
                output, is_error = await self.host.call_tool(block.name, block.input)
                if self.on_tool_call:
                    self.on_tool_call(block.name, block.input, output, is_error)
                results.append({
                    "type": "tool_result",
                    "tool_use_id": block.id,
                    "content": output,
                    "is_error": is_error,
                })
            self.messages.append({"role": "user", "content": results})

        return "I couldn't finish that within the step limit. Could you rephrase or narrow the request?"


def _text_of(response) -> str:
    return "\n".join(b.text for b in response.content if b.type == "text").strip()
