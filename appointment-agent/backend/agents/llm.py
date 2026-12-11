"""LLM provider factory.

Providers (LLM_PROVIDER): anthropic (default when ANTHROPIC_API_KEY is set), openai, gemini, mock.
`mock` is a clearly identified, deterministic stand-in that emits real tool calls through the
same LangGraph graph so the full demo runs without any API key.
"""
from __future__ import annotations

import logging
from typing import Any, Callable

from langchain_core.messages import AIMessage, BaseMessage, SystemMessage

from config.settings import Settings, get_settings
from tools.booking_tools import ALL_TOOLS

log = logging.getLogger(__name__)

LLMRunner = Callable[[list[BaseMessage], str, dict], AIMessage]


def _chat_model(settings: Settings, provider: str):
    if provider == "anthropic":
        from langchain_anthropic import ChatAnthropic

        return ChatAnthropic(model=settings.anthropic_model, api_key=settings.anthropic_api_key,
                             max_tokens=settings.llm_max_tokens, timeout=settings.llm_timeout_seconds, max_retries=2)
    if provider == "openai":
        from langchain_openai import ChatOpenAI

        return ChatOpenAI(model=settings.openai_model, api_key=settings.openai_api_key,
                          max_tokens=settings.llm_max_tokens, timeout=settings.llm_timeout_seconds, max_retries=2)
    if provider == "gemini":
        from langchain_google_genai import ChatGoogleGenerativeAI

        return ChatGoogleGenerativeAI(model=settings.gemini_model, google_api_key=settings.google_api_key,
                                      max_output_tokens=settings.llm_max_tokens, max_retries=2)
    raise ValueError(f"Unknown LLM provider '{provider}'")


def model_name(settings: Settings, provider: str) -> str:
    return {"anthropic": settings.anthropic_model, "openai": settings.openai_model,
            "gemini": settings.gemini_model}.get(provider, "rule-based mock")


def build_llm_runner() -> tuple[str, LLMRunner]:
    settings = get_settings()
    provider = settings.resolved_provider()
    if provider == "mock":
        from agents.mock_llm import MockToolCallingLLM

        mock = MockToolCallingLLM()
        log.warning("Using MOCK LLM (no API key configured). Set ANTHROPIC_API_KEY to use Claude.")
        return provider, lambda messages, system_prompt, state: mock.invoke(messages, state)

    model = _chat_model(settings, provider).bind_tools(ALL_TOOLS)
    log.info("LLM configured", extra={"provider": provider, "model": model_name(settings, provider)})

    def run(messages: list[BaseMessage], system_prompt: str, state: dict[str, Any]) -> AIMessage:
        try:
            return model.invoke([SystemMessage(content=system_prompt), *messages])
        except Exception as exc:  # network / auth / rate-limit after SDK retries
            log.exception("LLM call failed", extra={"provider": provider})
            return AIMessage(content=("Sorry — I couldn't reach the AI service just now "
                                      f"({type(exc).__name__}). Please try again in a moment; nothing has been booked or changed."))

    return provider, run
