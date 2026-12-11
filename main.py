"""Console entry point.

    python main.py            # choose clinic or flower shop
    python main.py --verbose  # also print each tool call and its result
"""

import sys
from pathlib import Path

import anthropic
from dotenv import load_dotenv

# Copy ANTHROPIC_API_KEY (and any other settings) from .env into the environment,
# where anthropic.Anthropic() looks for them. Variables already set in the shell win.
# utf-8-sig also reads files saved with a BOM (PowerShell 5.1, some Windows editors).
load_dotenv(Path(__file__).parent / ".env", encoding="utf-8-sig")

from agent import BookingAgent
from domains.clinic import CLINIC
from domains.flower_shop import FLOWER_SHOP

DOMAINS = {"1": CLINIC, "2": FLOWER_SHOP}


def choose_domain():
    print("What would you like to book?")
    print("  1) Clinic appointment")
    print("  2) Flowers from the flower shop")
    while True:
        choice = input("Enter 1 or 2: ").strip()
        if choice in DOMAINS:
            return DOMAINS[choice]


def main() -> None:
    verbose = "--verbose" in sys.argv
    domain = choose_domain()
    agent = BookingAgent(domain, verbose=verbose)

    print(f"\n=== {domain.name} ===  (type 'exit' to quit)\n")
    print(f"Agent: {domain.greeting}\n")

    while True:
        try:
            user_text = input("You: ").strip()
        except (EOFError, KeyboardInterrupt):
            print("\nGoodbye!")
            return
        if not user_text:
            continue
        if user_text.lower() in ("exit", "quit", "bye"):
            print("Agent: Thank you, goodbye!")
            return

        try:
            reply = agent.chat(user_text)
        except anthropic.AuthenticationError:
            print("Error: no valid credentials. Run `ant auth login` or set ANTHROPIC_API_KEY.")
            return
        except anthropic.RateLimitError:
            # History is kept as is; the next message simply continues the conversation.
            print("Agent: I'm a bit busy right now, please try again in a moment.\n")
            continue
        except anthropic.APIStatusError as e:
            print(f"Error from the API ({e.status_code}): {e.message}")
            return
        except anthropic.APIConnectionError:
            print("Error: could not reach the API. Check your internet connection.")
            return

        print(f"\nAgent: {reply}\n")


if __name__ == "__main__":
    main()
