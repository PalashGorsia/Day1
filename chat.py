"""Terminal chat to test the agents:  python chat.py   (add --debug to see tool calls)"""
import logging
import sys

from dotenv import load_dotenv

load_dotenv()

from clinic.agents import AGENTS, OutOfQuota, Session  # noqa: E402
from clinic.db import init_db  # noqa: E402

if "--debug" in sys.argv:
    logging.basicConfig(level=logging.INFO, format="  [%(name)s] %(message)s")

init_db()
session = Session()
print("Clinic Assistant (type 'quit' to exit, 'new' for a new patient)\n")
while True:
    try:
        text = input("You: ").strip()
    except (EOFError, KeyboardInterrupt):
        break
    if not text:
        continue
    if text.lower() in ("quit", "exit"):
        break
    if text.lower() == "new":
        session = Session()
        print("--- new conversation ---\n")
        continue
    try:
        reply = session.chat(text)
    except OutOfQuota as e:
        print(f"\n[!] {e}\n")
        continue
    who = AGENTS[session.active_agent].name
    print(f"\n{who}: {reply}\n")
