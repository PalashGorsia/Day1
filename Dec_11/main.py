"""Interactive CLI entrypoint for the Clinic & Florist Booking Agent."""

import argparse
import json
import sys

import config
from agent.interactive_agent import InteractiveBookingAgent
from agent.llm_client import detect_llm_provider
from backend.database import DatabaseManager


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Interactive Multi-Domain Booking Agent (Clinic Appointments & Florist Orders)"
    )
    parser.add_argument(
        "--env",
        choices=config.VALID_RUNTIME_ENVS,
        default=config.DEFAULT_RUNTIME_ENV,
        help="Runtime environment context: auto (multi-domain), clinic, or florist.",
    )
    parser.add_argument(
        "--mode",
        choices=config.VALID_INTELLIGENCE_MODES,
        default=config.DEFAULT_INTELLIGENCE_MODE,
        help="Intelligence mode: auto (LLM if configured else local), local, or llm.",
    )
    parser.add_argument(
        "--db",
        default=str(config.DEFAULT_DB_PATH),
        help="Path to SQLite database file.",
    )
    parser.add_argument(
        "--trace",
        action="store_true",
        help="Print backend read/write tool calls after every turn.",
    )
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    db = DatabaseManager(args.db)
    agent = InteractiveBookingAgent(
        db=db,
        runtime_env=args.env,
        intelligence_mode=args.mode,
    )
    session = agent.get_or_create_session(runtime_env=args.env, intelligence_mode=args.mode)
    provider = detect_llm_provider()

    print("=" * 72)
    print("  Interactive Booking Agent (Clinic & Florist)")
    print(f"  Runtime Env: {session.runtime_env} | Mode: {session.intelligence_mode} | LLM: {provider or 'Local Playbook Engine'}")
    print("  Commands: /env <auto|clinic|florist>, /state, /reset, /quit")
    print("=" * 72)

    while True:
        try:
            user_input = input("\nYou > ").strip()
        except (EOFError, KeyboardInterrupt):
            print("\nGoodbye!")
            return 0

        if not user_input:
            continue
        if user_input.lower() in ("/quit", "/exit", "quit", "exit"):
            print("Goodbye!")
            return 0
        if user_input.lower().startswith("/env "):
            new_env = user_input.split(maxsplit=1)[1].strip().lower()
            if new_env not in config.VALID_RUNTIME_ENVS:
                print(f"Invalid env '{new_env}'. Choose one of: {', '.join(config.VALID_RUNTIME_ENVS)}")
                continue
            session = agent.get_or_create_session(session_id=session.session_id, runtime_env=new_env)
            print(f"[System] Runtime environment switched to '{session.runtime_env}'. Draft reset.")
            continue
        if user_input.lower() == "/state":
            print(
                json.dumps(
                    {
                        "runtime_env": session.runtime_env,
                        "active_domain": session.active_domain,
                        "stage": session.stage,
                        "draft": session.draft,
                        "validation_retries": session.validation_retries,
                    },
                    indent=2,
                )
            )
            continue
        if user_input.lower() == "/reset":
            user_input = "reset"

        resp = agent.handle_message(user_input, session_id=session.session_id)
        if args.trace and resp.tool_calls:
            print("\n  [Tool Trace]")
            for tc in resp.tool_calls:
                print(f"    - {tc['category'].upper()} {tc['tool_name']}({tc['arguments']}) -> success={tc['success']} ({tc['duration_ms']}ms)")
        print(f"\nAgent [{resp.active_domain or resp.runtime_env} | {resp.stage}] >\n{resp.reply}")


if __name__ == "__main__":
    sys.exit(main())
