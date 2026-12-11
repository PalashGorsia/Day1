"""Clinic appointment agent: a command-line chat.

    python main.py            # chat with the agent
    python main.py --tools    # list the tools the host found, then exit
"""

from __future__ import annotations

import argparse
import asyncio
import json
from pathlib import Path

from dotenv import load_dotenv

from framework import MCPHost, load_server_configs, make_agent

ROOT = Path(__file__).parent
# Tools that change data: the host asks the user before running them.
NEEDS_APPROVAL = {"book_appointment", "cancel_appointment"}


async def ask_approval(tool: str, args: dict) -> bool:
    print(f"\n  [approval] {tool}({json.dumps(args)})")
    answer = await asyncio.to_thread(input, "  Allow? [y/N] ")
    return answer.strip().lower() in {"y", "yes"}


def log_tool(name: str, args: dict, output: str, is_error: bool) -> None:
    status = "error" if is_error else "ok"
    print(f"  [tool] {name}({json.dumps(args)}) -> {status}")


async def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--tools", action="store_true", help="list MCP tools and exit")
    parser.add_argument("--quiet", action="store_true", help="hide tool-call logs")
    opts = parser.parse_args()

    load_dotenv()
    servers = load_server_configs(ROOT / "mcp_servers.json")

    async with MCPHost(servers, approval=ask_approval, approval_required=NEEDS_APPROVAL,
                       log_dir=ROOT / "logs") as host:
        if opts.tools:
            for t in host.tools:
                print(f"- {t['name']}: {t['description'].splitlines()[0]}")
            return

        agent = make_agent(host, (ROOT / "playbooks" / "clinic.md").read_text(),
                           None if opts.quiet else log_tool)
        print(f"Clinic assistant ready ({agent.label} {agent.model or '(auto model)'}). Type 'exit' to quit.\n")
        while True:
            try:
                user = (await asyncio.to_thread(input, "You: ")).strip()
            except (EOFError, KeyboardInterrupt):
                break
            if user.lower() in {"exit", "quit"}:
                break
            if not user:
                continue
            reply = await agent.chat(user)
            print(f"\nAgent: {reply}\n")


if __name__ == "__main__":
    asyncio.run(main())
