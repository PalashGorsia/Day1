"""Agent for any LLM with an OpenAI-compatible Chat Completions API.

Providers so far: Grok (xAI) and Groq. Each needs only a base URL, an API-key
variable, a model variable and a list of preferred models. To add another,
add an entry to PROVIDERS.

Same interface as framework.agent.Agent (chat(), messages, model, label),
so the MCP host, playbook, CLI and web UI work unchanged.
"""

from __future__ import annotations

import json
import os
from dataclasses import dataclass
from typing import Any

from openai import AsyncOpenAI

from .agent import ToolLogFn
from .mcp_host import MCPHost

MAX_TOOL_ROUNDS = 15


@dataclass(frozen=True)
class Provider:
    label: str
    base_url: str
    key_env: str
    model_env: str
    preferred_models: tuple[str, ...]   # first one the key can access is used
    key_url: str


PROVIDERS = {
    "grok": Provider(
        label="Grok", base_url="https://api.x.ai/v1",
        key_env="XAI_API_KEY", model_env="GROK_MODEL",
        preferred_models=("grok-4.3", "grok-4", "grok-4-fast", "grok-3", "grok-3-mini"),
        key_url="https://console.x.ai",
    ),
    "groq": Provider(
        label="Groq", base_url="https://api.groq.com/openai/v1",
        key_env="GROQ_API_KEY", model_env="GROQ_MODEL",
        preferred_models=("openai/gpt-oss-120b", "llama-3.3-70b-versatile",
                          "moonshotai/kimi-k2-instruct", "openai/gpt-oss-20b",
                          "llama-3.1-8b-instant"),
        key_url="https://console.groq.com/keys",
    ),
}

# Models in a provider's list that can't chat (speech, guard, image ...).
_NOT_CHAT = ("whisper", "tts", "guard", "image", "vision", "embed", "playai", "orpheus", "compound")


class OpenAICompatAgent:
    def __init__(self, provider: str, host: MCPHost, system_prompt: str,
                 model: str | None = None, on_tool_call: ToolLogFn | None = None):
        self.provider = PROVIDERS[provider]
        api_key = os.environ.get(self.provider.key_env)
        if not api_key:
            raise ValueError(f"{self.provider.key_env} is not set. Add it to .env "
                             f"(get a key at {self.provider.key_url}).")
        self.client = AsyncOpenAI(api_key=api_key, base_url=self.provider.base_url)
        self.label = self.provider.label
        self.host = host
        self.system_prompt = system_prompt
        self.model = model or os.environ.get(self.provider.model_env)
        self.on_tool_call = on_tool_call
        self.messages: list[dict[str, Any]] = []
        self.tools = [{
            "type": "function",
            "function": {"name": t["name"], "description": t["description"],
                         "parameters": t["input_schema"]},
        } for t in host.tools]

    async def _pick_model(self) -> str:
        """Choose a model this key can use (only when the model variable isn't set)."""
        available = [m.id async for m in self.client.models.list()]
        for name in self.provider.preferred_models:
            if name in available:
                return name
        chat = sorted(m for m in available if not any(x in m.lower() for x in _NOT_CHAT))
        if not chat:
            raise ValueError(f"No chat model available for this {self.label} key. Models: {available}")
        return chat[-1]

    async def chat(self, user_text: str) -> str:
        if not self.model:
            self.model = await self._pick_model()
        self.messages.append({"role": "user", "content": user_text})

        for _ in range(MAX_TOOL_ROUNDS):
            response = await self.client.chat.completions.create(
                model=self.model,
                messages=[{"role": "system", "content": self.system_prompt}, *self.messages],
                tools=self.tools,
                tool_choice="auto",
            )
            msg = response.choices[0].message
            calls = msg.tool_calls or []
            assistant: dict[str, Any] = {"role": "assistant", "content": msg.content or ""}
            if calls:
                assistant["tool_calls"] = [{
                    "id": c.id, "type": "function",
                    "function": {"name": c.function.name, "arguments": c.function.arguments or "{}"},
                } for c in calls]
            self.messages.append(assistant)

            if not calls:
                return (msg.content or "").strip()

            for call in calls:
                await self._run_tool(call)

        return "I couldn't finish that within the step limit. Could you rephrase or narrow the request?"

    async def _run_tool(self, call) -> None:
        """Run one tool call on the MCP host and append its result to the conversation."""
        try:
            args = json.loads(call.function.arguments or "{}")
            output, is_error = await self.host.call_tool(call.function.name, args)
        except json.JSONDecodeError:
            args, output, is_error = {}, "Invalid JSON in tool arguments. Try again.", True
        if self.on_tool_call:
            self.on_tool_call(call.function.name, args, output, is_error)
        content = f"ERROR: {output}" if is_error else output
        self.messages.append({"role": "tool", "tool_call_id": call.id, "content": content})
