"""Model layer: the agent loop talks to this, not to a provider directly.

Pick the provider with environment variables:

  LLM_PROVIDER   claude (default) | ollama | groq | gemini | openrouter | openai-compatible
  LLM_MODEL      model name (each provider has a default below)
  LLM_API_KEY    key for groq / gemini / openrouter (not needed for ollama or claude)
  LLM_BASE_URL   only for openai-compatible (any server with the OpenAI chat API)

Claude uses the Anthropic SDK. Every other provider uses the OpenAI-compatible
chat API through the `openai` package.
"""

from __future__ import annotations

import json
import os
from dataclasses import dataclass, field

def _load_dotenv() -> None:
    """Read KEY=VALUE lines from .env next to this file. Real environment variables win."""
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env")
    if not os.path.exists(path):
        return
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                key, value = line.split("=", 1)
                os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


_load_dotenv()

PRESETS = {
    # name: (base_url, default model, needs key)
    "ollama":     ("http://localhost:11434/v1", "qwen2.5:7b", False),
    "groq":       ("https://api.groq.com/openai/v1", "llama-3.3-70b-versatile", True),
    "gemini":     ("https://generativelanguage.googleapis.com/v1beta/openai/", "gemini-2.5-flash", True),
    "openrouter": ("https://openrouter.ai/api/v1", "", True),
}


@dataclass
class ToolCall:
    id: str
    name: str
    input: dict
    bad_args: str | None = None   # set when the model sent arguments that are not valid JSON


@dataclass
class Step:
    texts: list[str] = field(default_factory=list)
    calls: list[ToolCall] = field(default_factory=list)
    stop: str = "end"             # end | tool_use | refusal | max_tokens


class LLMError(Exception):
    """A problem talking to the model, already worded for the person."""


# ---------------------------------------------------------------- Claude


class ClaudeBackend:
    def __init__(self, model: str | None):
        import anthropic
        self.anthropic = anthropic
        self.client = anthropic.AsyncAnthropic()
        self.model = model or "claude-opus-5-5"
        self.effort = os.environ.get("AGENT_EFFORT", "medium")
        self.label = f"Claude · {self.model}"

    def format_tools(self, tools: list[dict]) -> list[dict]:
        return [{"name": t["name"], "description": t["description"], "input_schema": t["schema"]} for t in tools]

    def add_user(self, history: list, text: str) -> None:
        last = history[-1] if history else None
        if last and last["role"] == "user" and isinstance(last["content"], list):
            last["content"].append({"type": "text", "text": text})   # follows tool results
        else:
            history.append({"role": "user", "content": text})

    def add_results(self, history: list, results: list[tuple[str, str, bool]]) -> None:
        history.append({"role": "user", "content": [
            {"type": "tool_result", "tool_use_id": i, "content": text, "is_error": err} for i, text, err in results]})

    async def step(self, history: list, system: str, tools: list[dict]) -> Step:
        a = self.anthropic
        try:
            r = await self.client.beta.messages.create(
                model=self.model, max_tokens=16000, system=system, tools=tools, messages=history,
                thinking={"type": "adaptive"}, output_config={"effort": self.effort},
                betas=["server-side-fallback-2026-07-01"], fallbacks="default")
        except TypeError as e:
            if "authentication method" in str(e):
                raise LLMError("No Claude credentials found. Run `ant auth login` or set ANTHROPIC_API_KEY, "
                               "or switch LLM_PROVIDER to a free model.") from None
            raise
        except a.AuthenticationError:
            raise LLMError("Claude rejected the credentials.") from None
        except a.RateLimitError:
            raise LLMError("Rate limited - wait a moment and try again.") from None
        except a.APIStatusError as e:
            raise LLMError(f"Claude API error {e.status_code}: {e.message}") from None
        except a.APIConnectionError:
            raise LLMError("Could not reach the Claude API - check the network.") from None
        history.append({"role": "assistant", "content": r.content})
        s = Step()
        for b in r.content:
            if b.type == "text" and b.text.strip():
                s.texts.append(b.text.strip())
            elif b.type == "tool_use":
                s.calls.append(ToolCall(b.id, b.name, dict(b.input)))
        s.stop = {"refusal": "refusal", "max_tokens": "max_tokens"}.get(r.stop_reason,
                                                                        "tool_use" if s.calls else "end")
        return s


# ---------------------------------------------------------------- OpenAI-compatible (free models)


class OpenAICompatBackend:
    def __init__(self, provider: str, model: str | None):
        import openai
        self.openai = openai
        if provider == "openai-compatible":
            base_url, default_model, needs_key = os.environ.get("LLM_BASE_URL", ""), "", False
            if not base_url:
                raise LLMError("Set LLM_BASE_URL for the openai-compatible provider.")
        else:
            base_url, default_model, needs_key = PRESETS[provider]
        key = os.environ.get("LLM_API_KEY", "")
        if needs_key and not key:
            raise LLMError(f"Set LLM_API_KEY for {provider}.")
        self.model = model or default_model
        if not self.model:
            raise LLMError(f"Set LLM_MODEL for {provider}.")
        self.provider = provider
        self.client = openai.AsyncOpenAI(base_url=base_url, api_key=key or "not-needed", timeout=300)
        self.label = f"{provider} · {self.model}"

    def format_tools(self, tools: list[dict]) -> list[dict]:
        return [{"type": "function", "function": {"name": t["name"], "description": t["description"],
                                                  "parameters": t["schema"]}} for t in tools]

    def add_user(self, history: list, text: str) -> None:
        history.append({"role": "user", "content": text})

    def add_results(self, history: list, results: list[tuple[str, str, bool]]) -> None:
        for i, text, err in results:
            history.append({"role": "tool", "tool_call_id": i, "content": ("ERROR: " if err else "") + text})

    async def step(self, history: list, system: str, tools: list[dict]) -> Step:
        o = self.openai
        try:
            r = await self.client.chat.completions.create(
                model=self.model, messages=[{"role": "system", "content": system}, *history],
                tools=tools, temperature=0.2)
        except o.AuthenticationError:
            raise LLMError(f"{self.provider} rejected the API key (LLM_API_KEY).") from None
        except o.RateLimitError:
            raise LLMError(f"{self.provider} free-tier limit reached - wait a minute and try again.") from None
        except o.NotFoundError:
            raise LLMError(f"Model '{self.model}' not found on {self.provider}."
                           + (f" Run: ollama pull {self.model}" if self.provider == "ollama" else "")) from None
        except o.APIStatusError as e:
            raise LLMError(f"{self.provider} error {e.status_code}: {e.message}") from None
        except o.APIConnectionError:
            hint = " Is Ollama running (ollama serve)?" if self.provider == "ollama" else ""
            raise LLMError(f"Could not reach {self.provider}.{hint}") from None
        choice = r.choices[0]
        msg = choice.message
        s = Step()
        if msg.content and msg.content.strip():
            s.texts.append(msg.content.strip())
        entry: dict = {"role": "assistant", "content": msg.content or ""}
        if msg.tool_calls:
            entry["tool_calls"] = []
            for tc in msg.tool_calls:
                raw = tc.function.arguments or "{}"
                try:
                    args, bad = json.loads(raw), None
                    if not isinstance(args, dict):
                        args, bad = {}, raw
                except json.JSONDecodeError:
                    args, bad = {}, raw
                s.calls.append(ToolCall(tc.id, tc.function.name, args, bad))
                entry["tool_calls"].append({"id": tc.id, "type": "function",
                                            "function": {"name": tc.function.name, "arguments": raw}})
        history.append(entry)
        if s.calls:
            s.stop = "tool_use"
        elif choice.finish_reason == "length":
            s.stop = "max_tokens"
        elif choice.finish_reason == "content_filter":
            s.stop = "refusal"
        return s


def make_backend():
    provider = os.environ.get("LLM_PROVIDER", "claude").lower()
    model = os.environ.get("LLM_MODEL") or os.environ.get("AGENT_MODEL") or None
    if provider == "claude":
        return ClaudeBackend(model)
    if provider in PRESETS or provider == "openai-compatible":
        return OpenAICompatBackend(provider, model)
    raise LLMError(f"Unknown LLM_PROVIDER '{provider}'. Use claude, ollama, groq, gemini, openrouter "
                   "or openai-compatible.")
