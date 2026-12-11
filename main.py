"""Chat with the agent in the terminal:  python main.py"""

import uuid

from dotenv import load_dotenv

load_dotenv()

from agent.graph import build_graph, last_reply  # noqa: E402


def main() -> None:
    graph = build_graph()
    config = {"configurable": {"thread_id": str(uuid.uuid4())}}
    print("General agent ready. Try booking an appointment or ordering flowers. Ctrl+C to quit.\n")
    while True:
        try:
            text = input("You: ").strip()
        except (EOFError, KeyboardInterrupt):
            print()
            break
        if not text:
            continue
        result = graph.invoke({"messages": [{"role": "user", "content": text}]}, config)
        print(f"[{result['domain']}] Agent: {last_reply(result)}\n")


if __name__ == "__main__":
    main()
