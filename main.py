"""Terminal chat for the clinic + Flourished flower-shop booking agent."""
import asyncio

from agent.runner import Agent


async def main():
    agent = Agent()
    print(f'Booking assistant [{agent.model}]. Type "exit" to quit.\n')
    while True:
        try:
            text = (await asyncio.to_thread(input, "you> ")).strip()
        except (EOFError, KeyboardInterrupt):
            break
        if not text:
            continue
        if text.lower() in ("exit", "quit"):
            break
        try:
            print(f"\nbot> {await agent.reply(text)}\n")
        except Exception as e:
            print(f"\n[error] {type(e).__name__}: {str(e)[:300]}\n")


if __name__ == "__main__":
    asyncio.run(main())
