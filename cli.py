#!/usr/bin/env python3
"""Interactive terminal CLI for the Gemini-powered Clinic & Florist Booking Agent."""

from __future__ import annotations

import argparse
from pathlib import Path

from dotenv import load_dotenv

from app.agent import InteractiveBookingAgent
from app.database import BookingDatabase

load_dotenv(Path(__file__).resolve().parent / ".env")


def main() -> None:
    parser = argparse.ArgumentParser(description="Interactive Clinic & Florist Booking Agent CLI (Gemini)")
    parser.add_argument(
        "--env",
        choices=["auto", "clinic", "florist"],
        default="auto",
        help="Runtime environment context (auto, clinic, or florist).",
    )
    args = parser.parse_args()

    db = BookingDatabase()
    agent = InteractiveBookingAgent(db=db)
    runtime_env = args.env
    session_id: str | None = None

    print("=== Smart Booking Assistant (Gemini | Clinic & Florist) ===")
    print(f"Runtime Environment: {runtime_env}")
    print("Commands: '/env auto|clinic|florist', '/reset', '/db', 'exit'\n")

    while True:
        try:
            user_input = input(f"You ({runtime_env})> ").strip()
        except (EOFError, KeyboardInterrupt):
            print("\nGoodbye!")
            break

        if not user_input:
            continue
        if user_input.lower() in {"exit", "quit"}:
            print("Goodbye!")
            break
        if user_input.startswith("/env "):
            new_env = user_input.split(maxsplit=1)[1].strip().lower()
            if new_env in {"auto", "clinic", "florist"}:
                runtime_env = new_env
                print(f"[Switched runtime_env -> {runtime_env}]\n")
            else:
                print("[Usage: /env auto|clinic|florist]\n")
            continue
        if user_input == "/reset":
            if session_id:
                agent.reset_session(session_id, runtime_env=runtime_env)
            print("[Session reset]\n")
            continue
        if user_input == "/db":
            snap = db.snapshot()
            print(f"Appointments: {len(snap['appointments'])} | Flower Orders: {len(snap['flower_orders'])}\n")
            continue

        try:
            resp = agent.chat(
                message=user_input,
                session_id=session_id,
                runtime_env=runtime_env,
            )
        except Exception as exc:
            print(f"\n[Error]: {exc}\n")
            continue

        session_id = resp["session_id"]
        print(f"\nAssistant [{resp['detected_intent'] or 'clarify'} | gemini]:")
        print(resp["reply"])
        if resp["trace"]:
            steps = " -> ".join(
                f"{t['step']}({t.get('tool') or t.get('model') or t.get('record_id')})"
                for t in resp["trace"]
            )
            print(f"[Trace: {steps}]")
        print()


if __name__ == "__main__":
    main()
