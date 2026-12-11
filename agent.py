"""Terminal version of the booking agent.

    python agent.py --app clinic     # running inside the clinic software
    python agent.py --app florist    # running inside the florist software
    python agent.py                  # auto: the agent works out the intent

Model: set LLM_PROVIDER (claude, ollama, groq, gemini, openrouter) - see llm.py.
Type 'exit' to quit, 'reset' to start a new conversation.
"""

from __future__ import annotations

import argparse
import asyncio
import json

from mcp import ClientSession
from mcp.client.stdio import stdio_client

from core import Conversation, load_tools, server_params
from llm import LLMError, make_backend


def show(events: list[dict], verbose: bool) -> dict | None:
    """Print events; return the approval request if there is one."""
    for ev in events:
        if ev["type"] == "text":
            print(f"\nAgent: {ev['text']}")
        elif ev["type"] == "tool" and verbose:
            res = ev["result"]
            print(f"  -> {ev['name']}({json.dumps(ev['input'])})")
            print(f"  <- {'ERROR ' if ev['is_error'] else ''}{res[:300]}{'...' if len(res) > 300 else ''}")
        elif ev["type"] == "approval":
            return ev
    return None


async def main() -> None:
    parser = argparse.ArgumentParser(description="Clinic / florist booking agent")
    parser.add_argument("--app", choices=["clinic", "florist", "auto"], default="auto")
    parser.add_argument("--quiet", action="store_true", help="hide tool calls")
    args = parser.parse_args()

    try:
        backend = make_backend()
    except LLMError as e:
        print(e)
        return

    async with stdio_client(server_params(args.app)) as (read, write):
        async with ClientSession(read, write) as session:
            await session.initialize()
            tools = await load_tools(session)
            print(f"Booking agent ({args.app}) - {backend.label}")
            print(f"MCP tools: {', '.join(t['name'] for t in tools)}")
            print("Type 'exit' to quit, 'reset' to start over.\n")
            convo = Conversation(args.app, backend, session, tools)

            while True:
                try:
                    user = input("You: ").strip()
                except (EOFError, KeyboardInterrupt):
                    print()
                    break
                if not user:
                    continue
                if user.lower() in {"exit", "quit"}:
                    break
                if user.lower() == "reset":
                    convo = Conversation(args.app, backend, session, tools)
                    print("(new conversation)\n")
                    continue
                try:
                    pending = show(await convo.send(user), not args.quiet)
                    while pending:
                        print(f"\n  [approval] The agent wants to run {pending['name']}:")
                        for k, v in pending["input"].items():
                            print(f"     {k}: {v}")
                        ok = input("  Allow? (y/n) ").strip().lower() in {"y", "yes"}
                        pending = show(await convo.decide(ok), not args.quiet)
                except LLMError as e:
                    print(f"\n{e}")
                print()


if __name__ == "__main__":
    asyncio.run(main())
