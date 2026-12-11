import os

from .agent import Agent
from .mcp_host import MCPHost, ServerConfig, load_server_configs
from .openai_compat_agent import PROVIDERS, OpenAICompatAgent

CHOICES = ("groq", "grok", "claude")


def make_agent(host, system_prompt, on_tool_call=None):
    """Pick the LLM from the environment.

    LLM_PROVIDER=groq|grok|claude chooses it. If that isn't set, the first
    provider with a key is used: GROQ_API_KEY, then XAI_API_KEY, then Claude.
    """
    provider = os.environ.get("LLM_PROVIDER", "").lower()
    if provider not in CHOICES:
        provider = next((p for p in ("groq", "grok") if os.environ.get(PROVIDERS[p].key_env)), "claude")
    if provider == "claude":
        return Agent(host, system_prompt, on_tool_call=on_tool_call)
    return OpenAICompatAgent(provider, host, system_prompt, on_tool_call=on_tool_call)


__all__ = ["Agent", "OpenAICompatAgent", "PROVIDERS", "MCPHost", "ServerConfig",
           "load_server_configs", "make_agent"]
