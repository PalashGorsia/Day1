"""The Claude chat model shared by every node in the graph."""

import os

from langchain_anthropic import ChatAnthropic

MODEL = os.environ.get("AGENT_MODEL", "claude-opus-5-5")


def get_llm(effort: str = "medium") -> ChatAnthropic:
    return ChatAnthropic(
        model=MODEL,
        max_tokens=16000,
        output_config={"effort": effort},
        # If a safety classifier declines a request, the API retries it on a
        # fallback model server-side instead of returning a refusal.
        betas=["server-side-fallback-2026-07-01"],
        model_kwargs={"fallbacks": "default"},
    )
