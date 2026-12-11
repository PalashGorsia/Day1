"""Chat with the agent in the terminal.
Commands: /new (new conversation)  /debug (show tool calls)  /quit"""
import json

from agent import BookingAgent

agent = BookingAgent()
session = agent.get_session()
debug = False

print("Booking assistant (CareWell Clinic + Bloom Florist). Type /quit to exit, /debug for tool calls.\n")
while True:
    try:
        text = input("You: ").strip()
    except (EOFError, KeyboardInterrupt):
        break
    if not text:
        continue
    if text == "/quit":
        break
    if text == "/new":
        session = agent.get_session()
        print("-- new conversation --\n")
        continue
    if text == "/debug":
        debug = not debug
        print(f"-- debug {'on' if debug else 'off'} --\n")
        continue

    out = agent.chat(session, text)
    if debug:
        print(f"  [router: {out['router']['domain']}] [emergency: {out['emergency']['emergency']}]")
        for t in out["trace"]:
            print(f"  -> {t['tool']}({json.dumps(t['input'], ensure_ascii=False)})")
            print(f"     {json.dumps(t['output'], default=str, ensure_ascii=False)[:300]}")
    print(f"\nAssistant: {out['reply']}\n")
    for a in out["completed_actions"]:
        print(f"  ✔ saved: {a['kind']} -> {a['result']}\n")
