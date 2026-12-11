"""Settings shared by every Claude call (official `anthropic` Python SDK)."""

import os

import anthropic

MODEL = os.environ.get("AGENT_MODEL", "claude-opus-5-5")
MAX_TOKENS = 16000

# If a safety classifier declines a request, the API re-runs it on a fallback
# model server-side instead of returning a refusal.
FALLBACK = {"betas": ["server-side-fallback-2026-07-01"], "fallbacks": "default"}


def make_client() -> anthropic.Anthropic:
    # Reads ANTHROPIC_API_KEY, or the sign-in saved by `ant auth login`.
    return anthropic.Anthropic()
