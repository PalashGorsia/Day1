"""Environment-aware booking agent powered by OpenRouter's free model.

Step A: config.py decides the runtime environment (never the LLM).
Step B: the application loads the matching playbook.
Step C: the matching tools are exposed to the agent.
Step D: the agent runs the conversation.

Usage:
    python main.py
    ENVIRONMENT=flower_shop python main.py
"""

from __future__ import annotations

import sys
from dataclasses import dataclass

from agents import (
    Agent,
    ModelSettings,
    OpenAIChatCompletionsModel,
    Runner,
    set_tracing_disabled,
)
from openai import AsyncOpenAI

from config import (
    ENVIRONMENT,
    OPENROUTER_API_KEY,
    OPENROUTER_BASE_URL,
    OPENROUTER_MODEL,
)
from playbooks.clinical import CLINICAL_PLAYBOOK
from playbooks.flower_shop import FLOWER_PLAYBOOK
from tools.booking_tools import CLINICAL_TOOLS, FLOWER_SHOP_TOOLS

# The SDK traces to OpenAI by default. Turn that off so the only outbound
# model calls go to OpenRouter.
set_tracing_disabled(True)


@dataclass
class RuntimeContext:
    environment: str


def build_model() -> OpenAIChatCompletionsModel:
    """Create an OpenRouter-backed model using the OpenAI-compatible API."""
    if not OPENROUTER_API_KEY:
        raise RuntimeError(
            "OPENROUTER_API_KEY is not set. Add it to booking-agent/.env and rerun."
        )

    client = AsyncOpenAI(
        api_key=OPENROUTER_API_KEY,
        base_url=OPENROUTER_BASE_URL,
    )
    return OpenAIChatCompletionsModel(
        model=OPENROUTER_MODEL,
        openai_client=client,
    )


def build_agent() -> Agent:
    """Select the playbook and tool set for the runtime environment."""
    if ENVIRONMENT == "clinical":
        playbook = CLINICAL_PLAYBOOK
        tools = CLINICAL_TOOLS
    elif ENVIRONMENT == "flower_shop":
        playbook = FLOWER_PLAYBOOK
        tools = FLOWER_SHOP_TOOLS
    else:
        raise ValueError(f"Unsupported environment: {ENVIRONMENT}")

    return Agent(
        name="Booking Agent",
        instructions=playbook,
        tools=tools,
        model=build_model(),
        # Never fall back to another provider that could charge the account.
        model_settings=ModelSettings(
            extra_body={"provider": {"allow_fallbacks": False}}
        ),
    )


def main() -> None:
    if not OPENROUTER_API_KEY:
        print(
            "OPENROUTER_API_KEY is not set. Add it to booking-agent/.env and rerun.",
            file=sys.stderr,
        )
        raise SystemExit(1)

    agent = build_agent()
    # Passed through for tools/guardrails later; the app already made the
    # environment choice before the agent was constructed.
    context = RuntimeContext(environment=ENVIRONMENT)

    print(f"Booking Agent ({ENVIRONMENT}) - type 'quit' to exit.")
    print(f"Model: {OPENROUTER_MODEL}")

    conversation: list = []
    while True:
        try:
            user_input = input("\nCustomer: ").strip()
        except (EOFError, KeyboardInterrupt):
            print()
            break

        if not user_input:
            continue
        if user_input.lower() in {"quit", "exit"}:
            break

        conversation.append({"role": "user", "content": user_input})
        result = Runner.run_sync(agent, conversation, context=context)
        print(f"\nAgent: {result.final_output}")

        # Keep the tool calls and answers so follow-up turns have context.
        conversation = result.to_input_list()


if __name__ == "__main__":
    main()
